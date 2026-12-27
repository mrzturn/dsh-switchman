# dsh-switchman

[English](./README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | **Français** | [Deutsch](./README.de.md) | [Italiano](./README.it.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

## Instructions de session

Dans Paramètres → dsh-switchman → **Instructions**, les éditeurs Markdown définissent le texte avant et après le prompt système. Chaque nouvelle session fige ces valeurs ; les modifications ultérieures n'affectent pas les sessions existantes. Avec un préréglage ordinaire, les deux textes sont dans la couche système ; le texte final est en dernière position lors de l'assemblage initial et de la reconstruction, mais des sections système peuvent être ajoutées ensuite. Un préréglage à prompt complet utilise le champ séparé avant le premier message utilisateur et place aussi la doctrine switchman par défaut dans la couche utilisateur, de priorité inférieure au système. Le repliement de Switchman protège ce message, mais la compression native de DSH peut le modifier ou le supprimer. Les instructions occupent du contexte ; un stockage d'instantanés indisponible ou corrompu peut empêcher le démarrage ou la poursuite d'une session.

> **La famille switchman**, même auteur, même orchestration : [opencode-switchman](https://github.com/mrzturn/opencode-switchman) (l'original OpenCode) · [zcode-switchman](https://github.com/mrzturn/zcode-switchman) (le portage ZCode) · **dsh-switchman** (ce dépôt, l'édition DeepSeek Harness).

![dsh-switchman — le niveau d'eau du contexte manie l'aiguillage et envoie chaque tâche sur la bonne voie](docs/assets/hero.svg)

> Le contexte sur un compteur. Les tâches se dispatchent seules.

## Pourquoi en avoir besoin

À force de travailler avec DSH, on finit par se heurter à deux problèmes : la session s'alourdit à mesure que la conversation s'étire — l'historique gonfle le contexte à des centaines de milliers de tokens, le modèle commence à oublier, à ralentir, à coûter cher, et le /compact manuel avale des détails à chaque compression ; et quand un agent délègue, c'est pour de mauvaises raisons — la tâche est lourde, ou le parallélisme est là pour qui veut le prendre —, et un subagent tout neuf reconstruit à partir de zéro tout ce que la session savait déjà, ce qui coûte plus que cela n'économise.

dsh-switchman est un plugin pour [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). Une fois installé, le modèle principal continue de travailler lui-même — simplement avec plus de discernement : il choisit ses combats, confie les menus travaux à des couloirs bon marché et laisse le routage par intention faire atterrir l'urgent ou le difficile sur le bon modèle, se réservant ce qui mérite vraiment d'être fait en personne ; il rejette le superflu pour ne garder que l'essentiel — l'historique digéré se replie en résumés compacts pendant que le niveau d'eau mesure chaque dépense, et le contexte voyage toujours léger ; et quand déléguer se justifie vraiment — hygiène du contexte, un second point de vue ou ta demande explicite —, il peut faire venir des coéquipiers permanents qui se partagent le travail sur un tableau commun pendant qu'il se réserve le dispatch et la réception ; il ne forme jamais une équipe seulement parce qu'il y a beaucoup à faire. Ce n'est pas un nouveau modèle — c'est une doctrine d'orchestration accrochée à DSH, accompagnée d'une page de réglages. Concrètement, il fait dix choses :

**1. Trim automatique du contexte : la session s'allonge, le coût reste plat.** Un `/compact` manuel vous fait attendre, perd du détail et transperce le cache de prompt du fournisseur. Le moteur de trim automatise tout cela : les pans digérés de la conversation sont repliés en résumés déterministes compacts aux limites d'inactivité (un side model les rédige ; sous pression d'urgence, le repli est mécanique, sans appel de modèle), et chaque requête sortante est reconstruite depuis l'état de repli — les blocs de résumé tiennent lieu des pans repliés, la queue vivante est conservée au mot près. Le journal de session stocké n'est jamais réécrit, et rien ne touche le flux en pleine diffusion. Les replis ne font qu'ajouter et la reconstruction est déterministe : le préfixe sérialisé reste identique à l'octet près entre deux replis et le cache du fournisseur continue de toucher ; toute défaillance interne retombe en fail-open vers le passage transparent — jamais une requête cassée. Quatre niveaux entièrement automatiques (barrière de croissance / ligne budget / pression / urgence), plus un mode advisory où le modèle replie lui-même — la mécanique est détaillée plus bas dans « Trim automatique du contexte ».

**2. Niveau d'eau du contexte : les longues sessions ne débordent jamais.** Chaque tour compte en direct les tokens de la session et les confronte à trois lignes d'eau qui durcissent par paliers : 80k (soft, réglable) demande des lectures plus étroites — seule l'ingestion massive de faible valeur peut être déléguée, jamais parce que la pression est haute ; 130k (hard) resserre le budget de lecture par appel et pousse à conclure ; 200k (force) déclenche la remise automatique — le document de remise est écrit (le journal de session à ajout seul constitue la sauvegarde complète), le contexte compacté, la session réveillée pour continuer, et la tâche ne s'interrompt jamais. Les subagents d'arrière-plan encore en course à cet instant ne sont pas perdus pour autant : leurs id, descriptions de tâche et chemins de rapport sont consignés dans le document de remise, et la session relancée sait où récupérer les rapports au lieu de redéspatcher en double ; chaque subagent dispatché embarque en outre son propre plafond strict : une fois atteint, il écrit son résumé HANDOFF et se retire. Le niveau d'eau lit la vue après trim — ce que le modèle voit réellement —, si bien qu'une session très repliée n'est plus coincée sur les lignes hautes. Sans moteur de pliage (trim désactivé ou mesure seule) l'échelle ne s'applique pas telle quelle, elle se déduit des trois mêmes valeurs — force et hard gardent chacun 90% de leur valeur (hard jamais au-dessus du palier force dérivé), soft est le premier arrivé entre la valeur soft et départ de session + 20k (`wmNoFoldTiers` = `derive`; `inherit` reprend les valeurs telles quelles) — et les lignes soft et hard libèrent une permission de dispatch étroite : une sous-tâche autoportante qui exige plusieurs étapes d'outils, ou une lecture dont la sortie brute est volumineuse, peut désormais être déléguée, tandis que la lecture du chemin critique, les décisions et la vérification restent en main. Pliage actif, ces lignes ne portent aucun texte de dispatch au-delà de cette clause étroite. Quand l'automatique ne vous convient pas : `/ctx-pause` arrête toutes les actions (la mesure continue), `/ctx-resume` rétablit à tout moment — et après un redémarrage, tout revient tout seul ; `/ctx-handover` déclenche à la demande la même remise, sans attendre le plafond. Un subagent qui revient à son niveau d'eau passe la main — ce n'est jamais la fin du travail : le contexte du parent porte une ligne d'exécution qui nomme le subagent, ce qu'il a établi et ce qui reste, avec le tag exact pour le prochain dispatch, et la doctrine fait de la continuation un devoir. La continuation est par défaut un subagent tout neuf (le même enfant seulement tant que le pliage est actif et que son contexte se tient à ou sous sa ligne soft) ; trois continuations de suite sans que le reste rétrécisse arrêtent la ligne et demandent à l'utilisateur. Pliage actif, les lignes soft et hard du subagent restent muettes — le moteur de pliage gère le contexte — et chaque résultat de lecture est plafonné individuellement (`wmFoldReadCapTokens`, 8000 tokens) : un `read` / `glob` / `grep` trop volumineux est tronqué au plafond avec un avertissement qui indique le prochain `offset` / `limit` ; la lecture continue dans le même tour et rien n'est refusé, `bash` compte mais n'est jamais tronqué.

**3. Routage par intention : le message arrive, le modèle prend sa place.** Une fois « Automatique (routage par intention) » choisi pour la session, chaque message utilisateur est d'abord typé par un petit modèle classifieur, qui le fait atterrir sur le meilleur candidat — chaque candidat porte une note de capacité d'une ligne qui guide le choix. La décision est verrouillée pour le tour : si la confiance manque ou que la fenêtre de cache est encore ouverte, le modèle courant reste en place (son cache de prompt continue de rapporter) ; on ne bascule que lorsque la confiance est suffisante ou que le modèle courant ne fait pas partie des candidats. Le basculement se fait en silence à la couche d'appel — aucun bruit de « modèle changé » dans la session — pendant qu'une pastille au-dessus du champ de saisie affiche la route et la confiance en direct. Comme classifieur, les petits modèles de décision comme les modèles de conversation génériques conviennent ; candidats, seuils et fenêtre de cache sont toujours à une page de réglages.

**4. Agent Teams : passer du solo à la direction d'une équipe.** Activé par défaut — la doctrine d'équipe est active dès l'installation ; pour revenir au dispatch subagent léger, il suffit de la désactiver. Deux interrupteurs indépendants dans la page de réglages : **Agent Teams** injecte la doctrine d'équipe (orchestration self-first : le travail reste par défaut dans cette session, délégation seulement pour l'hygiène du contexte ou un second point de vue + vérification par paliers + discipline du tableau partagé) et active automatiquement l'Agent Teams de DSH — le modèle principal peut faire venir des coéquipiers permanents (`spawn_teammate`), déposer du travail sur le tableau partagé (`team_task_*`) et s'écrire avec eux. Quand former une équipe suit une discipline claire : chaque tour est évalué contre trois étiquettes structurelles de contrainte — sous-tâches parallélisables, frontières de permissions, lacunes de compétence — et dès que deux sont réunies, la précondition structurelle d'une équipe permanente est remplie — décider de déléguer ou non reste l'affaire de la règle self-first, et une fois la délégation décidée, l'équipe est le canal préféré ; sinon le dispatch par subagent reste la voie par défaut lorsqu'une délégation se justifie et les équipes ne se forment que sur demande explicite ; le poids de la tâche, le volume de lecture et la pression de contexte ne sont jamais des raisons de déléguer. Éteint, les clauses d'équipe disparaissent sans trace, et aucun outil n'est retiré aux sessions en cours. **Synchronisation de la whitelist des modèles de subagents** écrit l'union des six pools en bloc dans la whitelist d'autorisation de DSH — switchman devient l'unique source de vérité, sans double configuration (effective comme instantané par nouvelle session).

**5. Six pools de dispatch : le bon modèle pour chaque tâche.** Le couloir se choisit d'abord par catégorie de tâche — ce que contient un couloir ne décide jamais du couloir choisi : economy (sortie massive tolérante aux erreurs, quand le pas cher suffit), mechanical (travail régi par des règles avec une barrière de correction — codemods, migrations, scaffolding, génération de tests, requêtes scriptées), main (sous-tâches autoportantes qui demandent du jugement), hard (un second avis sur une décision que vous avez déjà, venant d'un autre modèle — jamais « c'est lourd, passez la main »), vision (seulement quand le modèle de la session ne peut pas lire l'entrée), review (critique d'un artefact : relecture indépendante ou relecture adverse). Les catégories ne s'appliquent qu'à un dispatch que la règle self-first justifie déjà, elles n'ajoutent donc aucune raison de déléguer. Dans la page de réglages, vous cochez les candidats, les classez par priorité (avec tiers S/A/B/C en option) et épinglez un effort de raisonnement pour chaque route — le menu déroulant des niveaux reflète ce que ce modèle supporte réellement, pas trois niveaux génériques. Chaque prompt du modèle principal embarque le bloc `[SWITCHMAN:POOLS]` — les catégories de couloirs plus votre table classée —, et le modèle principal choisit d'abord le couloir, puis prend les entrées de ce couloir dans l'ordre où elles sont listées. Le mode d'exécution a trois états : off / advice / enforce (enforce = tout modèle hors pool est refusé sans appel).

**6. Préférences de langue : une question posée une fois, retenue pour toujours.** Un menu déroulant chacun pour les réponses, les commentaires de code et la documentation, avec un scope global ou par projet (`.switchman/lang.json`). Ne rien régler est permis — au premier besoin, on vous pose la question une fois dans la langue de votre interface DSH, la réponse est retenue, et chaque session suivante s'y conforme automatiquement.

**7. Langue de l'interface : le plugin parle votre langue aussi.** Tout en haut de la page de réglages, une nouvelle section « Interface » accueille un menu déroulant « Langue de l'interface » (clé de réglage `uiLocale`) : Auto (suit la langue de l'appli DeepSeek Harness ; chinois simplifié par défaut) ou n'importe quelle langue de l'interface du plugin, toujours affichée par son endonyme, jamais traduite. Elle ne bascule que l'interface du plugin lui-même — le badge d'en-tête, le panneau d'accueil et la page de réglages —, pas la langue de l'appli DSH : l'aperçu est immédiat, sans redémarrage ; l'enregistrement retient le choix ; le prochain démarrage le restaure ; tout échec retombe sur la langue de l'appli ; et tous les dictionnaires voyagent dans le bundle, sans téléchargement.

**8. Vérification par paliers : chaque modification est contrôlée.** Chaque modification est vérifiée dans la session qui l'a écrite ; celle qui touche à la logique cœur / sécurité / cohérence des données, ou qui atteint du code que cette session n'a pas lu, passe au testeur, et celle qui dépasse 300 lignes ou touche à cette logique a en plus un relecteur indépendant. Le modèle du relecteur est choisi pour éviter celui de « l'agent qui a écrit le diff », autant que les pools le permettent ; quand c'est vraiment impossible, la conclusion le déclare DOWNGRADED. Dites « pas d'équipes » et il repasse aussitôt en solo.

**9. `/vision` : même un modèle purement textuel peut travailler avec des images.** Quand le modèle principal ne sait pas lire les images, DSH refuse les messages avec image dès l'entrée. Collez l'image, tapez `/vision où est l'erreur sur cette image`, et l'image est confiée à un modèle du pool multimodal pour lecture ; les conclusions reviennent dans la session courante. Un avertissement apparaît tôt au-dessus du champ de saisie — « le modèle courant ne sait pas lire les images » ; si un envoi d'image ordinaire est refusé, le brouillon est réécrit une fois en `/vision` et renvoyé tout seul, sans rien retaper ; sans pool multimodal configuré, la commande refuse et donne les indications de configuration.

**10. Retour correctif des éditions ratées : l'édition qui échoue s'explique elle-même.** Quand un remplacement littéral (`edit` / `str_replace_editor`) échoue avec « old_str introuvable » ou « correspondances multiples », le plugin diagnostique le fichier sur place (lecture seule, n'écrit jamais), intercepte l'erreur native et la remplace par un retour autocorrectif : le old_str manque-t-il vraiment (le fichier a changé depuis votre lecture) ou a-t-il été déjoué par des espaces de fin de ligne / une dérive d'indentation (avec l'ancre exacte pour corriger) ; en cas de correspondances multiples, chaque occurrence est citée avec son numéro de ligne et des extraits bornés ; l'outil `edit` reçoit en plus l'indication `replace_all` ; et après le troisième échec de même type sur le même fichier, une ligne « changer de stratégie » s'ajoute. Activé par défaut (`editFeedbackEnabled`) ; le diagnostic est au mieux de ses capacités — tout échec interne laisse passer l'erreur native intacte.

Un seul modèle ? Ça vaut quand même l'installation — le trim automatique, le contrôle du niveau d'eau et la vérification par paliers se moquent du nombre de modèles, et une longue session mono-modèle en profite tout autant. Le routage par intention ne prend son sens qu'avec plusieurs candidats de modèle ; laissez-le éteint jusqu'à ce que l'effectif s'élargisse.

## Skills incluses

- **db-query** — vérification MySQL / Redis en lecture seule : exécuter du SQL pour recouper les enregistrements, contrôler les clés de cache / TTL et la cohérence entre stores ; refuse toute écriture. Initialisation au premier usage (voir ci-dessous).
- **git-commit-message** — produit un texte de commit conforme aux conventions. Du texte seulement ; il ne lance jamais git à votre place.
- **requirement-docs** — une spécification unifiée pour l'analyse des besoins / PRD / documents de conception, avec archivage dans `docs/requirements-and-design/`.
- **sharp-review** — revue contradictoire d'une idée, d'un plan, d'un design ou d'une décision : cadrage des prémisses, faiblesses réelles (5 au maximum, jamais gonflées) avec preuve et correction au moindre coût, chemins alternatifs, pré-mortem, verdict « continuer / corriger un point puis continuer / arrêter ». Chargée uniquement sur demande ; pas pour les diffs de code.
- **advisory-modes** — cinq modèles de réflexion à la demande, à structure de sortie fixe : clarifier d'abord, planifier à rebours depuis le but, regard d'expert, tableau de décision, exploiter le matériau. Chargé uniquement quand on en nomme un ; jamais le comportement par défaut.

## Démarrage rapide

**Prérequis** : DSH 0.4.0-rc.1 ou plus récent (`engines.dsh` = `>=0.4.0-rc.1` ; les préversions comptent). Sur un runtime plus ancien, le gestionnaire de plugins signale la plage comme une exigence non satisfaite et bloque l'installation et l'activation — aucune version postérieure à 1.18.0 ne s'y installe.

1. **Installer** — depuis n'importe quelle session d'agent, ou depuis la page de gestion des plugins Web :

   ```
   plugin_manager: install_bundle  target=dsh-switchman
   ```

   ou depuis un checkout local (en lien ; après mise à jour, refaire `remove_bundle` + `install_bundle`) :

   ```
   plugin_manager: install_bundle  target=/path/to/dsh-switchman
   ```

   ou depuis un terminal avec la commande `dsh` — choisissez le profil correspondant à votre façon d'exécuter DSH :

   ```bash
   dsh plugin --profile web add dsh-switchman      # Web GUI
   dsh plugin --profile desktop add dsh-switchman   # appli desktop
   ```

2. **Redémarrer DSH** — quittez complètement l'application puis rouvrez-la (recharger la page ne suffit pas) pour que la table des modules client reconnaisse le bundle.

3. **Configurer** — Réglages → dsh-switchman, ou « Switchman » dans la barre latérale de la page d'accueil. Tout tient sur une seule page ; la voici — un passage de haut en bas et c'est réglé :

   Chaque onglet est replié ; ouvrez celui que vous configurez pour voir sa capture et ses notes.

   <details>
   <summary>Général</summary>

   ![Page de réglages de dsh-switchman, onglet « Général »](docs/assets/tabs/general-fr.png)

   - **Interface** — la langue de l'interface du plugin lui-même. Sur la capture, « Français » est sélectionné : c'est l'aperçu immédiat, toute la page bascule sur-le-champ ; par défaut, c'est le chinois simplifié (`uiLocale` = `zh`) ; « Auto » suit la langue de l'appli DSH. Le choix est retenu à l'enregistrement, et on peut repasser sur « Auto » à tout moment.
   - **Langue** — la langue de ce que produit l'agent. Le scope de la capture est « Global (ce profil) » (possible aussi par projet, chacun lit son `.switchman/lang.json`) ; les trois menus déroulants réponses / commentaires de code / documentation sont tous fixés sur « Français (fr) », chacun suivi d'une ligne d'état « actuel : … ». Tout laisser vide se fait sans douleur : une question posée une fois au premier usage, puis retenue.

   </details>

   <details>
   <summary>Instructions</summary>

   ![Page de réglages de dsh-switchman, onglet « Instructions »](docs/assets/tabs/instructions-fr.png)

   - **Instructions** — trois champs Markdown : le texte placé avant le prompt système, après celui-ci et avant le premier message utilisateur (le champ de couche utilisateur qu'utilisent les presets de prompt complet). Les nouvelles sessions figent le texte actuel ; le pliage de Switchman le protège, mais la compaction native de DSH peut encore le réécrire.

   </details>

   <details>
   <summary>Dispatch</summary>

   ![Page de réglages de dsh-switchman, onglet « Dispatch »](docs/assets/tabs/dispatch-fr.png)

   - **Pools de dispatch** — six cartes en une seule colonne : léger / mécanique / principal / haute difficulté / multimodal / révision. Chaque carte coche les modèles candidats groupés par fournisseur ; cochez « ordre manuel » et elle devient une liste de priorités numérotée, à réordonner avec ↑ ↓ ✕ ; chaque route peut épingler un effort de raisonnement (par défaut « suivre le couloir »). La ligne de résumé en haut se met à jour en direct ; sur la capture : « 4/6 pools réglés · 14 classés · mode Advice ».
   - **Classement des capacités + mode d'exécution** — l'union des modèles cochés dans les six pools, classée par capacité, les plus forts devant (sur la capture glm-5.3 ancré S et glm-5.3-flash ancré A) ; on peut réordonner et retirer ; le mode d'exécution va de advice / enforce (enforce = tout modèle hors pool est refusé sans appel).

   </details>

   <details>
   <summary>Intention</summary>

   ![Page de réglages de dsh-switchman, onglet « Intention »](docs/assets/tabs/intent-fr.png)

   - **Routage par intention** — l'interrupteur général, la route du petit modèle classifieur, le type de classifieur (chat / systemone), la liste de candidats indépendante (chacun avec sa note de capacité), la fenêtre de cache / seuil de confiance / timeout / budget d'historique et un modèle de repli facultatif. Une fois activé, le sélecteur de modèles gagne l'entrée localisée « Automatique (routage par intention) », et une pastille au-dessus du champ de saisie affiche le modèle routé et la confiance.

   </details>

   <details>
   <summary>Contraintes</summary>

   ![Page de réglages de dsh-switchman, onglet « Contraintes »](docs/assets/tabs/constraints-fr.png)

   - **Contraintes** — la couche consultative P0 : la ligne de balise `[SWITCHMAN:CONSTRAINTS]` avec la table des skills annotés, le répertoire du registre de skills (par défaut `<cwd>/.dsh-switchman/skills/`), les blocs `[SWITCHMAN:POOLS-FEEDBACK]` et `[SWITCHMAN:POOLS-DIFF]`, l'observabilité des résultats de dispatch et le retour correctif en cas d'échec d'édition. Purement consultatif : le comportement de dispatch ne change pas.

   </details>

   <details>
   <summary>Niveau d’eau</summary>

   ![Page de réglages de dsh-switchman, onglet « Niveau d’eau »](docs/assets/tabs/watermark-fr.png)

   - **Niveau d'eau du contexte** — les trois seuils (sur la capture 80000 / 130000 / 200000), le budget de lecture par appel (3500), le comportement du palier hard (passage à débit limité / blocage), l'interrupteur de remise automatique, le plafond indépendant des subagents et le sélecteur « Paliers sans pliage » (`wmNoFoldTiers` : dériver des valeurs ci-dessus — le réglage par défaut — ou les reprendre telles quelles) : tout tient dans cette zone. La ligne du bas porte les commandes : `/ctx-pause` suspend les interventions · `/ctx-resume` reprend · `/ctx-handover` écrit le document et remet immédiatement (il conduit la session jusqu'à une limite d'inactivité avant de compacter — le résultat peut prendre quelques minutes). Pliage actif, le **plafond de lecture en mode pliage** (`wmFoldReadCapTokens`, 8000) borne ce qu'un seul résultat de `read` / `glob` / `grep` peut retourner — un résultat trop volumineux est tronqué avec un avertissement, les lectures suivantes du tour continuent (`bash` est compté mais jamais tronqué).

   </details>

   <details>
   <summary>Élagage</summary>

   ![Page de réglages de dsh-switchman, onglet « Élagage »](docs/assets/tabs/trim-fr.png)

   - **Élagage du contexte** — le mode d'élagage et l'interrupteur d'élagage automatique, le pliage en paliers (T1 / T2 / T3), la compression au budget, l'intention de tâche protégée, les seuils de croissance / incrément / pression / urgence, les modèles de résumé et de repli pour le pliage, et le journal de débogage.

   </details>

   <details>
   <summary>Agent Teams</summary>

   ![Page de réglages de dsh-switchman, onglet « Agent Teams »](docs/assets/tabs/teams-fr.png)

   - **Équipe d'agents** — les deux interrupteurs, mode équipe et synchronisation de la liste blanche, arrivent activés ; sur la capture ils sont activés, avec sous chacun une ligne d'état de synchronisation.

   </details>

   <details>
   <summary>MCP</summary>

   ![Page de réglages de dsh-switchman, onglet « MCP »](docs/assets/tabs/mcp-fr.png)

   - **MCP** — le gestionnaire MCP de DSH : chaque serveur disponible pour ce profil, avec des actions pour tester, redémarrer, modifier et supprimer, plus un formulaire pour en ajouter un. Les changements de cet onglet s'enregistrent et prennent effet immédiatement.

   </details>

   <details>
   <summary>Compétences</summary>

   ![Page de réglages de dsh-switchman, onglet « Compétences »](docs/assets/tabs/skills-fr.png)

   - **Compétences** — les skills que DSH lit dans les répertoires natifs (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`) ; ceux qui sont intégrés (`advisory-modes`, `sharp-review`) sont signalés. Activez, modifiez, supprimez ou créez une skill sur place.

   </details>
    <details>
    <summary>Mémoire</summary>

    ![La page de réglages de dsh-switchman, onglet Mémoire](docs/assets/tabs/memory-fr.png)

    - **Mémoire** — les trois interrupteurs du haut (activer, écritures de l’agent, plafond de l’index) s’enregistrent avec la page ; le gestionnaire de mémoire ci-dessous liste les souvenirs d’un projet en trois vues (classés, à classer, corbeille) avec épingler / modifier / oublier, sélection et traitement par lot, un formulaire de création qu’ouvre **Nouveau souvenir** à côté des vues et qui se replie après un enregistrement (un souvenir créé là est classé d’emblée), et enregistre de lui-même. Le sélecteur de projet affiche pour chaque niveau le nombre de souvenirs **à classer** et signale à côté, de façon visible, les souvenirs en attente ; le sélecteur de **langue des souvenirs** voisin fixe la langue dans laquelle les nouvelles entrées sont écrites (réglage global par défaut, chaque projet peut le remplacer) ; tant que la page a des modifications non enregistrées, l’entrée **Switchman** de la barre latérale affiche un point rouge.

     </details>

     <details>
     <summary>Dossiers du projet</summary>

     ![La page de réglages de dsh-switchman, onglet Dossiers du projet](docs/assets/tabs/projects-fr.png)

     - **Dossiers du projet** — l’interrupteur du haut s’enregistre avec la page ; le gestionnaire ci-dessous répertorie, pour chaque espace de travail, le répertoire principal, les dossiers associés et leur niveau d’accès (Lecture seule / Modifiable). Il permet d’ajouter un dossier à chaque espace via « Ajouter un dossier » (sélecteur de répertoire natif), puis de le gérer avec le menu de niveau et « Supprimer » ; les changements sont enregistrés immédiatement.

     </details>

 4. **Vérifier** — un badge ⚡ « délégation autonome » apparaît dans l'en-tête de session (avec à côté une puce ◇ montrant le modèle de la session en cours) ; ou demandez simplement au modèle « quel est le titre du dernier paragraphe de ton prompt système » — la réponse doit mentionner la doctrine dsh-switchman.

**Initialisation de db-query au premier usage** (les dépendances du script s'installent dans le répertoire du skill — votre projet reste propre) :

```bash
bash <install-dir>/skills/db-query/scripts/setup.sh
```

**Conseils de choix du classificateur :** pour déployer le modèle de décision en local, le plus simple est de servir `d3:4b-mxfp8` avec Ollama : choisissez le type de classificateur « endpoint de décision (systemone) », renseignez l'endpoint avec `http://127.0.0.1:11434/v1/systemone` et indiquez `d3:4b-mxfp8` comme nom de modèle. Avec le classificateur de chat du catalogue LLM, privilégiez un petit modèle cloud, ou un petit modèle local sans capacité de réflexion (raisonnement) : désactiver la réflexion réduit à la fois la latence et le taux d'échecs par timeout de classification.

## Configuration par défaut

Voici l'ensemble complet des valeurs juste après une installation neuve (source faisant foi : le schéma zod de `host/config.js`).

**Interface et langues** : `uiLocale` = `zh` (chinois simplifié ; `auto` suit la langue de l'appli DSH) ; `langScope` = `project` ; `langConversation` = `zh-CN`; `langComments/Docs` = vides (réglage par défaut ; si vidé, une question posée une fois à la première session, puis retenue ; la langue des commentaires et de la documentation suit celle de la conversation).

**Pools de dispatch** : les six couloirs (economy/mechanical/main/hard/vision/review) démarrent sans candidats (= les modèles par défaut du système, aucune intervention) ; l'ordre manuel et l'effort épinglé sont désactivés/vides ; `dispatchEnforce` = `advice` (simple recommandation, rien n'est forcé).

**Niveau d'eau du contexte** : soft `80000` / hard `130000` / force `200000` tokens ; budget de lecture par appel `3500` ; comportement en cas de dépassement `cap` (tronquer avec avertissement) ; `wmAutoHandover` = activé (à force, écriture du document de remise + compactage automatiques) ; le plafond strict des subagents = activé (200k partagées) ; sans moteur de pliage les trois lignes se déduisent de ces valeurs — force × 0.9, hard = 90% de hard (jamais au-dessus du palier force dérivé), soft = min(soft, départ de session + 20k) — elles ne font qu'avancer, jamais reculer (`wmNoFoldTiers` = `derive`; `inherit` reprend les valeurs telles quelles). Pliage actif, les lignes soft/hard du subagent sont muettes et le plafond de lecture par résultat `wmFoldReadCapTokens` = `8000` tokens s'applique à `read` / `glob` / `grep` (un résultat trop volumineux est tronqué au plafond avec un avertissement qui indique le prochain `offset` / `limit` ; rien n'est refusé plus tard dans le tour ; `bash` compté, jamais tronqué). Continuation de la remise : un HANDOFF `partial` d'un subagent ouvre un rappel d'exécution chez le parent jusqu'à ce qu'un subagent de continuation démarre réellement (un dispatch que DSH refuse le laisse en place) ou qu'un tour de l'utilisateur commence ; trois continuations de suite sans reste visiblement rétréci — une liste non détaillée ne le montre jamais → STOP et demander à l'utilisateur, et un tour de l'utilisateur remet ce compteur à zéro.

**Agent Teams** : `teamsMode` = activé ; `syncWhitelist` = activé (les deux interrupteurs sont indépendants l'un de l'autre).

**Retour des éditions ratées** : `editFeedbackEnabled` = activé (réécrit avec un diagnostic en lecture seule les échecs natifs des outils d'édition ; désactivé, les erreurs natives passent intactes).

**Routage par intention** (indisponible par défaut ; il exige un classifieur + au moins un candidat + l'interrupteur général) : `intentEnabled` = désactivé (désactivé, l'entrée Auto reste cachée et les sessions déjà passées en Auto empruntent la chaîne de repli) ; route du classifieur non définie ; type de classifieur `chat` ; liste de candidats vide (les catégories préinstallées ne participent au routage qu'une fois un modèle renseigné) ; fenêtre de cache `300` s / seuil de confiance du basculement `80` / timeout de classification `60000` ms ; historique de `6` messages / `1200` caractères ; `intentFallbackRoute` facultative non définie, avec son propre effort au défaut du modèle si elle est configurée plus tard ; `intentContextWindow` = `250000`.

**Trim de contexte** : `trimEnabled` = activé ; `trimMode` = `auto` (rappels + outils de pliage + folds automatiques à la frontière d’inactivité : croissance / ligne budget / pression / urgence) ; porte de croissance `22500` + incrément `55000` tokens ; ligne budget activée (cible de compression = courant × `0.5`, plafonnée par le budget du pool) ; pression `45%` / urgence `90%` ; rappels advisory `50%` / `80%` ; queue protégée `6` messages ; plafond de cadence des folds `30` par heure ; modèle annexe non défini (suit le fournisseur/modèle de la session, pas l’effort de l’appel de session) ; sans pin d’effort explicite, on utilise le plus bas niveau de raisonnement activé dans les métadonnées du modèle, on choisit `off` pour les modèles à simple bascule, et on omet l’effort quand le raisonnement n’est pas pris en charge ou que les métadonnées sont indisponibles (défaut du modèle). La distillation en échelle partage cette route et cette politique ; une route fold-fallback configurée a un pin d’effort indépendant avec le même défaut selon le modèle. **Pliage en échelle activé** — T2 distille les résumés T1 accumulés (masse de 8000 tokens, ≥3 blocs), T3 distille T2 (masse de 6000 tokens, ≥2 blocs) ; le moteur ne montre jamais au modèle un niveau d’eau, un pourcentage ni un nombre de progression — détails dans la section « Trim automatique du contexte » ci-dessous et dans [docs/ladder-fold.md](./docs/ladder-fold.md).

**À savoir dès l'installation** : ① l'indisponibilité du routage par intention en sortie d'usine est un choix délibéré — trois étapes pour l'activer (classifieur, candidats, interrupteur) ; ② la fenêtre effective d'Auto vaut 250000 dès l'usine — le garde-fou garantit 0.8×fenêtre ≥ force (200000), si bien que la ligne de compactage cœur (200000) se confond avec la ligne de remise en douceur (200000) ; ③ l'effet le plus tangible dès l'usine est le trio de niveaux : 80k rétrécit les lectures / 130k resserre la lecture / 200k remet automatiquement (document + compactage) — sans aucun réglage.

## Mémoire

Réglages → dsh-switchman → onglet **Mémoire** (activée par défaut : `memoryEnabled`) donne au modèle une mémoire durable fondée sur des fichiers. Les souvenirs sont des fichiers Markdown avec frontmatter YAML sous `<DSH_HOME>/.dsh-switchman/memory/` — `projects/global/` pour ce qui vaut partout et `projects/<key>/` par projet, la clé étant le nom du répertoire du dépôt plus un hash court de son répertoire common Git (les worktrees liés partagent un projet ; hors d’un dépôt, on utilise le répertoire de session). Chacun a un nom, un type (`user`, `feedback`, `project`, `reference`, `other`), une description sur une ligne et un contenu de 4 KB au plus. Tant que la fonction est active, chaque étape porte un index court des souvenirs du projet actuel et globaux — nom, description, type, origine et date, au plus `memoryInjectMax` lignes (par défaut `12`, `0` = aucun) — et le modèle lit ou écrit à la demande avec `sw_memory_get`, `sw_memory_list`, `sw_memory_save` et `sw_memory_forget` : au plus cinq enregistrements par session, et tout contenu ressemblant à un secret est refusé sur toute voie d’écriture. `memoryAgentWrite` désactivé, la mémoire est en lecture seule pour l’agent et seul cet onglet modifie.

Le **gestionnaire de mémoire** de l’onglet liste les souvenirs d’un projet en trois vues — **Classés** (ce que le modèle voit), **À classer** (stocké mais non injecté : ce que le modèle écrit arrive ici et ne rejoint l’index qu’une fois classé depuis cet onglet, ou quand une session *ultérieure* enregistre à nouveau la même entrée — le réenregistrer dans la même session ne compte pas) et la **corbeille** — avec une case à cocher par ligne : cliquez sur un nom pour lire le contenu, **Épingler** / **Modifier** / **Oublier** depuis la ligne — oublier demande un second clic et déplace l’entrée vers la **corbeille**, où elle est restaurée ou supprimée définitivement — et créez-en de nouveaux avec **Nouveau souvenir** à côté des vues : le formulaire s’ouvre à la demande, se replie après un enregistrement, et un souvenir créé là est classé d’emblée (non épinglé). Cochez plusieurs lignes et la barre de lot les traite d’un coup — classer, déclasser, épingler, oublier, restaurer ou supprimer définitivement ; oublier et supprimer par lot demandent un second clic, et chaque requête porte le timbre de conflit de sa ligne. **Modifier** ouvre aussi l’historique conservé (les cinq dernières versions) ; un enregistrement qui a couru contre un autre rédacteur est refusé comme conflit au lieu d’écraser. Chaque changement s’enregistre de lui-même et ne salit jamais la sauvegarde de la page. Nouvelles routes sous `/api/dsh-switchman/memory` : `projects`, `trash` et `history` (`GET`), la collection et `status` (`POST`), `item` (`GET` / `PUT` / `DELETE`), `restore` et `purge` (`POST`). `language` (`GET` / `PUT`) lit et fixe la langue d’un niveau. Les nombres du sélecteur viennent de `projects` : chaque ligne porte `inbox` (entrées pas encore classées), `memoryLanguage` (le réglage du niveau : `""` non défini, `auto` = le modèle décide, ou un code de la liste autorisée) et `effectiveLanguage` (ce qui s’applique au niveau : son propre réglage, sinon le réglage global ; `""` = le modèle décide). Le réglage est une préférence et non un contenu — sans timbre, la dernière écriture l’emporte — et il est injecté en une ligne dans le contexte de fin, pour que la tête statique reste stable octet par octet.

## Dossiers du projet

Paramètres → dsh-switchman → onglet **Dossiers du projet** (activé par défaut : `projectFoldersEnabled`) permet au modèle de connaître les répertoires qu’un espace de travail couvre réellement. Un espace DSH possède un répertoire principal, mais un projet s’étend souvent sur plusieurs dépôts — le frontend ici, l’API là, un paquet partagé ailleurs. Associez ces dossiers à l’espace de travail et choisissez un niveau d’accès pour chacun :

- **Lecture seule** — le modèle voit et peut lire le dossier dans chaque session ; `edit`, `write`, `str_replace_editor`, `apply_patch` et `ssh_download` y sont refusés, et les commandes ne peuvent pas l’utiliser comme répertoire de travail.
- **Modifiable** — en plus de la lecture seule, l’écriture est autorisée : le dossier est enregistré comme racine inscriptible du bac à sable de la session (réenregistré après une reprise ou un fork) et les commandes peuvent être lancées depuis ce dossier (`workdir` de l’outil shell, répertoire de travail d’un nouveau terminal).

Chaque session inclut ensuite une courte ligne `[SWITCHMAN:PROJECT-FOLDERS]` indiquant le répertoire principal et le niveau de chaque dossier ; les sous-agents en héritent aussi. L’interrupteur s’enregistre avec la page, tandis que la liste ci-dessous s’enregistre séparément — **Ajouter un dossier** ouvre le sélecteur de répertoire natif (un dossier identique au répertoire principal ou qui le contient est refusé), et le menu de niveau ainsi que **Supprimer** enregistrent immédiatement. Si un autre onglet a modifié la liste entre-temps, elle est rechargée plutôt que remplacée. Les dossiers que DSH a lui-même ajoutés à l’espace de travail (ressources d’environnement 0.4) sont indiqués comme **Modifiable** à titre informatif (DSH les attache lui-même ; leur niveau n’est pas modifié ici). La puce **Dossiers du projet · N** dans l’en-tête de session affiche les dossiers de la session ouverte (survol pour voir les chemins et niveaux) et ouvre cet onglet.

Limites connues : les deux niveaux reposent sur les racines inscriptibles tout ou rien de DSH et sur les protections propres au plugin ; ils n’empêchent donc pas `cd <folder> && …` dans le texte d’une commande, une redirection du shell ou un `tee` vers le dossier, l’accès brut au système de fichiers depuis `cua_run_code` ni le confinement des processus Windows en **Lecture seule** ; les outils MCP ou de plugin inconnus échappent à la protection ; les sessions dont l’hôte impose son propre répertoire de travail ne reçoivent ni autorisations ni protections.

## Compétences

« Paramètres → dsh-switchman → **Compétences** » liste les compétences des répertoires natifs (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`) — lues directement sur le disque, donc une compétence ajoutée où que ce soit apparaît aussitôt — plus celles que le registre global résout et celles intégrées à dsh-switchman — toutes découvertes automatiquement, rien n'est déclaré à la main. Chaque ligne a un interrupteur : une compétence du système de fichiers s'éteint en écrivant `disable-model-invocation` / `user-invocable` dans son propre frontmatter (la réactiver restaure ce que le fichier contenait ; un commutateur écrit à la main n'est jamais supprimé), une compétence intégrée à dsh-switchman se bascule via les paramètres du plugin ; le registre prend le changement de lui-même, donc sans redémarrage. **Les compétences intégrées à dsh-switchman sont marquées et ne peuvent qu'être activées ou désactivées, jamais supprimées.** Une compétence qu'un plugin enregistre dans le registre global, ou qui vit dans un endroit en lecture seule (un paquet, le bundle de l'app, `.system`), est listée avec son motif de verrouillage et ne peut pas être modifiée ici. Les compétences qu'un préréglage d'agent ajoute de lui-même — son répertoire de compétences intégré et les plugins qu'il contient, comme `office` ou `computer-use` — appartiennent aux sessions de ce préréglage et ne sont pas listées ici.

Cliquez sur le nom d'une compétence pour lire sa description, quand l'utiliser, son fournisseur, son fichier, qui peut l'invoquer et son corps. Une compétence à vous (sous un répertoire de skills où vous pouvez écrire) se **modifie** (description et corps ; toute autre clé du frontmatter reste telle quelle) ou se **supprime** (le bouton demande un second clic) depuis sa ligne. **Les nouvelles compétences se créent dans le formulaire sous la liste** : un nom en lettres minuscules, chiffres et tirets simples, une description et le corps Markdown ; elle est enregistrée comme `~/.dsh/skills/<nom>/SKILL.md` et monte aussitôt dans la liste. **Réexaminer** relit le registre. Chaque changement s'enregistre seul et ne rend jamais sale l'enregistrement de la page. Nouvelles routes sous `/api/dsh-switchman/` : `skills` (GET), `skills-toggle`, `skills-create`, `skills-update`, `skills-delete`.

## Serveurs MCP

Paramètres → dsh-switchman → onglet **MCP** gère les serveurs MCP de DSH : la même liste que celle possédée par le `mcp-manager` natif (transports stdio et streamable-HTTP, environnement, en-têtes, délais, chargement des outils) — les serveurs restent donc visibles dans les paramètres natifs et continuent de tourner quand d'autres onglets sont enregistrés. L'onglet s'enregistre seul : son bouton **Enregistrer** n'écrit que cette liste, les modifications non enregistrées ne rejoignent jamais l'enregistrement de la page, et un point sur l'onglet les signale. **Tester** vérifie un serveur directement depuis le formulaire sans l'enregistrer (le brouillon est validé et démarré ; le résultat liste les outils ou la raison de l'échec), un serveur enregistré peut être **Redémarré** sur place, et l'insigne d'état suit l'état en direct du gestionnaire. Les noms doivent correspondre à `[A-Za-z0-9_-]{1,32}` ; si la liste avait changé ailleurs au moment d'enregistrer, un avis de conflit affiche la liste actuelle au lieu de l'écraser.

L'onglet commence par un **inventaire de tous les serveurs MCP que ce profil déclare** — configuration du gestionnaire, lignes `@deepseek-ai/dsh-mcp-manager/server` et serveurs enregistrés par des plugins —, chacun avec sa source et son état en direct. Une entrée de configuration se désactive, se modifie dans un formulaire en ligne ou se supprime depuis sa ligne ; chaque modification s'enregistre immédiatement pour son compte derrière la même barrière de conflit. Une ligne de serveur se modifie ici, mais se désactive par son propre champ « disabled » et ne se supprime que si le profil l'a insérée ; un serveur d'un plugin est en lecture seule ici (test et redémarrage fonctionnent, l'entrée se gère là où ce plugin est configuré). **Les nouveaux serveurs s'ajoutent dans le formulaire sous le bloc** : une nouvelle carte y reste jusqu'à son enregistrement, puis remonte dans l'inventaire, où elle se modifie désormais. Un serveur connecté ou qui a passé son dernier test porte une coche verte après son nom, un serveur en échec un point d'exclamation rouge ; **Réexaminer** relit la liste immédiatement et indique à côté du bouton si l'opération a réussi.

## Trim automatique du contexte

Les longues sessions restent bon marché : les plages de conversation consommées sont repliées en résumés déterministes compacts — entièrement automatiquement, sans casser le cache de prompts du fournisseur. À une frontière d'inactivité, le moteur de trim (`host/context-trim/`) choisit les plages qui valent un repli, un modèle annexe écrit le résumé (sous pression d'urgence seulement, c'est un fold mécanique sans appel de modèle annexe), et le fold est validé dans l'état de folds de la session. Dès lors, chaque requête sortante est reconstruite depuis cet état — des blocs de résumé remplacent les plages repliées, la queue vive reste intacte. La session stockée n'est jamais réécrite, et rien ne se passe en plein stream.

Niveaux d'automatisation (`trimMode`) :

- **`off`** — mesure seule : l'échantillonnage de l'usage et des hits de cache tourne toujours ; pas de bannière, pas de folds.
- **`advisory`** — le modèle de session se replie lui-même : les outils `ctx_trim_fold` et `ctx_trim_status` plus l’en-tête de protocole sont exposés. Quand la pression de session atteint `trimAdvisoryPercent` de la fenêtre effective, le moteur ajoute un rappel de repli épinglé sous forme de suffixe `user/message` à la fin de la surface de session active (pas à l’en-tête system du dispatch) — répété immédiatement au passage au niveau critique et supprimé dès que la pression repasse sous la ligne. À la ligne critique, le moteur exécute lui-même un fold mécanique de secours (délai de 90 s, `trimCriticalRelief` = activé).
- **`auto`** (par défaut) — tout ce qui précède, plus des folds automatiques à la frontière d’inactivité, en quatre paliers : une porte de croissance (croissance > `trimGrowthTokens` mesurée depuis le point bas après le dernier pli — l’ancre qui garde la porte armée après des plis confirmés à des points hauts de la view — ET un incrément compressible contigu ≥ `trimIncrementTokens`), une ligne budget (`trimBudgetEnabled`, activée par défaut : un plafond absolu de min(budget du pool, courant × `compressBudgetRatio`) qui se place entre pression et croissance et partage le plancher d'incrément de la porte, attrapant les views qu'un fold confirmé a laissées au-dessus du budget), un palier de pression (`trimPressurePercent` de la fenêtre de contexte) et un palier d’urgence (`trimEmergencyPercent` — un fold mécanique avec son propre refroidissement).

Les clés principales sont ci-dessous — l'ensemble complet (aussi `trimAdvisoryRepeatMs`, `trimLadderEnabled` et les seuils de l'échelle, `trimBudgetEnabled`, `compressBudgetRatio`, `trimProtectTaskIntent`) vit dans Réglages → dsh-switchman ; les valeurs par défaut viennent de `host/config.js` :

| Clé | Par défaut | Signification |
| --- | --- | --- |
| `trimEnabled` | `true` | Interrupteur maître. Désactivé, folding et métriques s'arrêtent totalement (le listener se dégrade en simple passage). |
| `trimMode` | `auto` | `off` mesure seule / `advisory` folds pilotés par le modèle / `auto` folds pilotés par le système. |
| `trimGrowthTokens` | `22500` | Porte de croissance : on plie quand la view sortante a grandi d'autant depuis le dernier fold. |
| `trimIncrementTokens` | `55000` | Compagnon de la porte : l'incrément compressible contigu doit aussi atteindre cette taille. |
| `trimPressurePercent` | `45` | Palier de pression : on plie quand l'usage de la view atteint ce pourcentage de la fenêtre de contexte. |
| `trimEmergencyPercent` | `90` | Palier d'urgence : fold mécanique forcé (sans appel de modèle annexe) à ce pourcentage. |
| `trimAdvisoryPercent` | `50` | Ligne de rappel advisory : à ce pourcentage de la fenêtre effective, le moteur invite le modèle à replier immédiatement via `ctx_trim_fold` (mode advisory uniquement). |
| `trimAdvisoryCriticalPercent` | `80` | Ligne critique : la franchir répète le rappel immédiatement (changement de palier), et le palier critique répète toutes les 45 s au lieu du bridage à palier égal de 120 s `trimAdvisoryRepeatMs`. |
| `trimWindowTokens` | `0` | Plafond de fenêtre effectif pour le calcul des paliers : calculé sur min(fenêtre du modèle, plafond). `0` = suit `wmForceTokens`. |
| `trimCriticalRelief` | `true` | Soulagement critique advisory : à la ligne critique, le moteur lui-même exécute un pliage mécanique (style urgence), avec un délai de 90 s. |
| — | — | Les pourcentages de trim ne sont pas comparables au compteur de contexte du composer : trim divise le dernier prompt payé (max de view/wire) par la fenêtre effective (plafond inclus) ; le compteur affiche la projection du prochain prompt sur la fenêtre complète du modèle. |
| `trimProtectedTail` | `6` | Les N derniers messages ne sont jamais repliés. |
| `trimMaxFoldsPerHour` | `30` | Plafond de cadence des folds par heure glissante pour le modèle annexe (les folds d'urgence en sont exemptés). |
| `trimSideModel` | non définie | Route du modèle annexe qui écrit les résumés. Vide = suivre le provider/model de la session, sans hériter de l'effort de cet appel ; les distillations ladder utilisent aussi cette route. L'effort du résumé peut être fixé séparément ; sans pin, les métadonnées du modèle déterminent le niveau de reasoning activé le plus bas ; pour un modèle limité à un interrupteur on/off, choisir off. Si le reasoning n'est pas pris en charge ou si les métadonnées sont indisponibles, aucun effort n'est envoyé et le comportement par défaut du modèle/de l'adaptateur s'applique. |
| `trimFoldFallbackModel` | non définie | Route de relance quand le modèle annexe de résumé échoue ; un fold de pression dégrade alors en mécanique. Vide = pas de repli. Le modèle de repli du fold choisi manuellement a un pin d'effort indépendant ; sans pin, appliquer la même recommandation par métadonnées que pour le modèle de résumé, et en l'absence de métadonnées, le défaut du modèle. Choisir une route avec de la marge sur cooldowns, contrôle de risque et concurrence. |
| `trimStateDir` | non défini | Redéfinit le répertoire d'état des folds. Vide = `<dshHome>/.dsh-switchman/state/trim/`. |
| `surfaceFold` | `true` | Expédie les folds validés sur la surface de session (paire d'événements : mesure shadow-price + remplacement `surfaceOp`). Désactivé, la vue reste en splice seul. |

**Chemins de déclenchement.** Les vérifications de paliers s'exécutent à la frontière d'inactivité et, en repli pour les hôtes où les événements d'état d'inactivité sont inaccessibles, après chaque fin de flux du modèle (limitées à une évaluation par 60 s et par session). Chaque décision — folds comme no-ops — est ajoutée comme une ligne `key=value` horodatée à `decisions.log` dans le répertoire d'état des folds (voir `trimStateDir`), donnant aux folds une piste d'audit hors ligne; le vocabulaire des lignes (`view-applied`, lignes de décision/résultat de fold, `surface-replace`, `surface-replace skipped reason=…`) est catalogué dans [docs/context-trim.md](./docs/context-trim.md).

**Vérité du fil et régime stationnaire.** Les lignes de décision portent `view=<n>` et, une fois qu'une réponse est arrivée, `wire=<n>` — le prompt réel du fournisseur (entrée non cachée + lecture de cache + écriture de cache, échantillonné depuis l'événement d'usage du stream). L'estimation de la view ne compte que le tableau de messages et lit toujours moins que le fil, du surcoût fixe (mesuré ≈ 17.3k : system prompt + schémas d'outils + persona), donc les paliers de pression et d'urgence évaluent sur `max(view, wire)`, et seul `wire` est une lecture de la taille du prompt. Sur une fenêtre de 150k, la dent de scie mesurée (sessions réelles, valeurs par défaut) fait tourner le fil à ≈ 40–44k juste après un fold ↔ 64–97.5k au suivant (≈27%–65% de la fenêtre), un fold par ~25k de croissance brute, le plafond étant arrimé à 97.5k par le palier de pression plutôt que par la fenêtre. Si `view` monte sans qu'aucune ligne `surface-replace` n'apparaisse jamais, lisez les lignes d'omission (`incomplete-seqs`, `no-service`, `compaction-lock`).

**Époques de compactage de l'hôte.** Les références de fold sont ancrées dans les identifiants de messages et les hachages de contenu ; quand l'hôte compacte lui-même l'historique renvoyé, tout le registre vieillit d'un coup : plus aucun bloc ne se localise, la vue retombe silencieusement sur l'historique brut (fail-open — le journal des décisions note `view-applied applied=0`), et le plugin ré-ancre sa base de croissance sur la vue post-compaction à la requête suivante. La compaction de l'hôte est donc la couche de rognage de dernier recours ; les folds du plugin font le travail fin au sein d'une époque de l'hôte. Certains dispatches remettent des tableaux de requête ou des objets d'options entièrement gelés (la boucle d'agent actuelle gèle en profondeur les requêtes assemblées) ; pour eux, `injectView` rapporte l'issue dans le journal des décisions : `nothing-to-apply` (aucun bloc de fold localisé — l'historique brut EST la vue), `in-place`/`swapped` (la vue pliée est partie avec la requête) ou `none` (un fold existait mais le dispatch gelé ne pouvait pas le transporter — l'historique brut part sur le fil). **Le remplacement de surface est le chemin d'expédition quand il est disponible** (`surfaceFold`, activé par défaut) : à la frontière sérielle `agent/turn-stopping` plus un balayage d'inactivité, le plugin ajoute l'événement de mesure shadow-price à la manière de l'hôte et UN remplacement `user/message` portant `surfaceOp {op:'replace', startSeq, endSeq}` avec des `sourceEventSeqs` couvrant chaque nœud de surface masqué — le même mécanisme que celui de la compaction de l'hôte elle-même —, de sorte qu'un fold validé rejoint le fil depuis le niveau source, dispatches gelés compris. Tant que les dispatches récents d'une session consignent `none`, la vue sert uniquement à la mesure : le niveau d'eau lit à la place le total rapporté par le fournisseur (le palier force et la remise automatique continuent de fonctionner). Les folds ne se mettent en pause que lorsque le canal de surface est lui aussi inutilisable — un test de capacité durable (session vivante exposant `append`/`surface.nodes`, aucun verrou de compaction ouvert), jamais une fenêtre de récence, si bien qu'un redémarrage ne fige plus le moteur. La bannière de rognage ne marque la ligne avec `wire=raw` que si aucun bloc de fold n'a jamais livré de remplacement de surface ; une session dont un bloc est déjà parti reste donc silencieuse d'un redémarrage à l'autre. Les hôtes sans le mécanisme de surface (ou avec l'option désactivée) gardent exactement cet ancien comportement.

**Comment les folds préservent les hits de cache.** Chaque fold repaye le préfixe une fois ; l'objectif est le coût amorti, pas un taux de hits parfait. Le moteur fait respecter le contrat de cache : les folds sont en ajout seul — la frontier n'avance que vers l'avant et la zone gelée n'est plus jamais éditée ; la view est reconstruite de façon déterministe depuis (historique, état des folds), donc le préfixe sérialisé reste identique à l'octet entre les folds et le cache du fournisseur continue de toucher ; les frontières de fold ne séparent jamais un tool-call d'assistant de son résultat ; les `trimProtectedTail` derniers messages sont exemptés ; et tout échoue ouvert — une erreur interne se dégrade en passage à travers, jamais en requête cassée.

**Arbitrage du compactage (retiré en 1.11.16).** L'arbitrage au niveau preset avec `auto: false` réduisait au silence le compactage automatique de DSH pour que le trim reste l'unique trimmer sémantique. Depuis 1.11.16 le bundle ne modifie aucun preset, donc le compactage automatique de DSH (ligne de pression entre les étapes, nouvelle tentative après débordement, compactage au changement de modèle) revient comme filet de sécurité d'usine derrière l'échelle de pliage du trim, plus précoce et déterministe ; la couche de trim défend déjà les epoch de compactage de l'hôte (ré-ancre sa base après une compaction et suspend le pliage sous un verrou de compaction ouvert). Le `/compact` manuel continue de marcher, et la remise du palier force (qui emprunte justement ce chemin manuel) reste intacte.

**L'échelle (v1.11) : pliage à étages T1/T2/T3.** Chaque pliage d'une plage brute produit un bloc T1. Quand les résumés T1 s'accumulent à leur tour (≥8000 tokens de masse de résumé sur ≥3 blocs), le moteur les distille en UN SEUL bloc T2 ; les T2 se condensent de la même façon en un T3 — les sessions d'un mois cessent de dériver vers le haut, parce que le sol plié ne grandit plus à chaque pliage. Les blocs consommés se désactivent (jamais supprimés), pour que la couverture reste exprimable et que le registre reste inspectable. La distillation passe par le même modèle annexe, à sa propre cadence de 120 s, avec une porte de masse pour rester rare (chaque distillation réécrit le fil à partir de son ancre — les portes de masse gardent ce coût rare exprès).

**Rien ne fuit vers le modèle.** Le moteur ne dit jamais au modèle de session un niveau d'eau, un pourcentage de remplissage, une taille de fenêtre ou un nombre de croissance — le jugement reste ancré dans la tâche (un modèle à qui l'on dit « tu es à 20 % » s'axe sur « ça a l'air sain » et refuse de plier). Ce que le modèle PEUT voir, à la demande, c'est `ctx_trim_status` : des plages compressibles concrètes avec leurs vraies tailles. Toute la mesure vit dans `decisions.log` et dans le badge de la page de réglages — des canaux humains. Le rappel de pression du mode advisory est l'exception délibérée : en mode `advisory`, le modèle pilote le pliage, donc le moteur lui dit bien la pression et la ligne de pliage, sur le canal d'instructions explicite.

**Héritage des forks.** Une session forkée (fork de sous-agent) hérite de l'état de folds du parent par copie-au-fork — mais seulement si l'état parent existe et si l'historique de l'enfant résout réellement la frontier du parent ; sinon l'enfant démarre propre. Un héritage par enfant, idempotent entre redémarrages.

**La bannière de niveaux lit la view.** La bannière de niveaux rapporte le nombre de tokens de la view sortante (ce que le modèle voit réellement après repli) au lieu du décompte stocké — une session fortement repliée n'épingle donc plus le niveau d'eau au palier hard.

## Fonctionnement

- La partie Host (`index.js` + `host/`) injecte les sections stables à l'octet près du prompt système (langue / couloirs / protocole de niveau d'eau / équipes) plus la ligne d'eau en direct via l'instantané de runtime-context de fin (un canal qui ajoute au lieu de réécrire la tête du prompt, si bien que le cache de prompt du fournisseur reste intact), ainsi que les deux verrous budget de lecture et enforce, et les quatre commandes slash (le trio ctx + `/vision`). Tout réglage enregistré prend effet au prochain assemblage de prompt — sans redémarrage. Dans les sessions PTC (appels d'outils programmatiques), le garde PTC s'affiche comme section finale et rappelle que chaque outil nommé doit être invoqué dans un programme `run_code` (`await tools.name(args)`), ce qui rend bien moins probables les rejets `unknown tool` quand des doctrines ou des catalogues de skills nomment des outils directement (une atténuation au niveau du prompt, pas une garantie absolue).
- La partie Client (`client.js`) rend la page de réglages, le badge ⚡ et la puce ◇ du modèle dans l'en-tête de session, ainsi que la bannière dynamique « remise en cours » ; les instantanés de configuration se lisent et s'écrivent via la famille de routes Host.
- L'entrée « Switchman » (le nom se localise selon la langue de l'interface) dans la barre latérale de la page d'accueil ouvre en un clic, sous forme de panneau central, cette même page de configuration ; l'entrée de réglages d'origine reste en place.
- `cordis.patch.yml` est en insertion seule depuis 1.11.16 : le bundle ne modifie aucun preset d'usine — la doctrine self-first est injectée à l'exécution comme section statique du system prompt (`switchman:doctrine`, ordre 10200, l'emplacement qu'occupait le persona suffix), si bien qu'elle atteint toutes les sessions, presets personnalisés compris, et une mise à niveau de DSH ne peut plus jamais casser la création de sessions. Les outils Agent Teams eux-mêmes viennent du bundle d'usine et s'activent automatiquement quand le mode équipe est allumé.

## Maintenance

- Depuis 1.11.16, rien à resynchroniser après une mise à niveau de DSH : le bundle ne porte aucun override de preset, donc les changements des presets d'usine ne peuvent pas le casser (la maintenance d'avant 1.11.16 — resynchroniser les listes répliquées à chaque changement de preset — prend sa retraite avec elles).
- Les lignes de protocole (tous les tags `[SWITCHMAN:*]` : LANG, POOLS, POOLS-FEEDBACK, POOLS-DIFF, WATERMARK, TEAMS, CONSTRAINTS, SKILLS, TRIM, PTC, PTC-LEDGER, VISION, HANDOVER, HANDOVER-REFRESH) restent volontairement en anglais et stables à l'octet — ne les localisez pas.
- `npm pack --dry-run` doit conserver la forme auditée (89 fichiers / ~771 kB compressés, ~2,4 Mo décompressés en 1.16.0). `docs/` reste hors du paquet (il n'est pas dans `package.json files`), tandis que les 11 fichiers README (l'anglais plus les 10 traductions `README.*`) sont toujours livrés par npm.
- **Zéro dépendance à l'exécution — un invariant strict.** Les paquets du plan hôte (`@deepseek-ai/schemastery`, cordis, …) ne sont déclarés que comme `peerDependencies`, et le DSH en cours d'exécution les fournit depuis sa propre copie. Une entrée `dependencies` ordinaire est physiquement installée dans l'espace de travail du profil (`<profile>/node_modules/…`), où elle masque la copie de l'hôte pour tout autre plugin résidant dans le profil — c'est exactement ce qui a fait planter le marché de plugins dshmarket quand 1.7.0 embarquait schemastery en dépendance (deux instances de schemastery dans un même processus ; les schémas du marché ne correspondaient plus à ceux de l'hôte). `scripts/validate.mjs` échoue si une entrée `dependencies` réapparaît, donc installer, mettre à jour ou retirer dsh-switchman ne peut jamais toucher ce que dshmarket ou tout autre bundle communautaire résout à l'exécution.

## Remerciements

La conception du pliage à étages (T1/T2/T3) s'inspire de [billion-context](https://github.com/ranxianglei/billion-context) — merci d'avoir publié l'idée en open source.

## Téléchargements

Tous les téléchargements npm depuis la première publication, en cumul — tracés à partir de l'[API officielle des téléchargements npm](https://api.npmjs.org/) et actualisés chaque jour par GitHub Actions ([script du graphique](scripts/downloads-chart.mjs)) :

![Téléchargements npm cumulés pour dsh-switchman](docs/assets/downloads.svg)

## License

MIT
