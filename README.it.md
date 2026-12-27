# dsh-switchman

[English](./README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | **Italiano** | [Português](./README.pt.md) | [Русский](./README.ru.md)

## Istruzioni di sessione

In Impostazioni → dsh-switchman → **Istruzioni**, gli editor Markdown impostano il testo prima e dopo il prompt di sistema. Ogni nuova sessione fissa questi valori; le modifiche successive non influenzano le sessioni esistenti. Nei preset ordinari entrambi i testi sono nel livello di sistema; quello finale è in coda all'assemblaggio iniziale e alla ricostruzione, ma possono seguire sezioni di sistema aggiunte in seguito. I preset con prompt completo usano invece il campo separato prima del primo messaggio utente e collocano anche la dottrina predefinita di switchman nel livello utente, con priorità inferiore al sistema. La compressione di Switchman protegge quel messaggio, ma la compattazione nativa di DSH può modificarlo o rimuoverlo. Le istruzioni consumano contesto; un archivio degli snapshot danneggiato o non disponibile può impedire l'avvio o la continuazione di una sessione.

> **La famiglia switchman**, stesso autore, stessa orchestrazione: [opencode-switchman](https://github.com/mrzturn/opencode-switchman) (l'originale per OpenCode) · [zcode-switchman](https://github.com/mrzturn/zcode-switchman) (il port per ZCode) · **dsh-switchman** (questo repository, l'edizione DeepSeek Harness).

![dsh-switchman — il livello dell'acqua del contesto comanda lo switchman, che devia la rotta](docs/assets/hero.svg)

> Contesto al contatore: ogni task trova da sé la corsia giusta.

## Perché serve

Se lavori con DSH, col passare del tempo ti imbatti in due cose: la sessione pesa sempre di più — la cronologia gonfia il contesto fino a centinaia di migliaia di token, il modello inizia a dimenticare, rallenta e costa di più, e il /compact manuale comprime perdendo dettagli nel farlo; e quando un agente delega, lo fa per le ragioni sbagliate — il compito è pesante, o il parallelismo è lì pronto da prendere —, e un subagent appena nato torna a derivare da zero tutto ciò che la sessione già sapeva, il che costa più di quanto faccia risparmiare.

dsh-switchman è un plugin per [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). Una volta installato, il modello principale continua a lavorare di persona — solo con più criterio: sceglie le sue battaglie, affida i lavoretti a corsie economiche e lascia che l'instradamento per intent faccia atterrare l'urgente o il difficile sul modello giusto, riservando a sé solo ciò che merita davvero un tocco personale; scarta il gonfio e distilla l'essenziale — le parti già digerite della conversazione si ripiegano in riassunti compatti mentre il livello dell'acqua misura ogni spesa, e il contesto viaggia sempre leggero; e quando delegare è davvero giustificato — igiene del contesto, una seconda prospettiva o una tua richiesta esplicita —, può arruolare compagni permanenti che si spartiscono il lavoro su un task board condiviso, mentre lui si riserva il dispatch e la verifica; non forma mai una squadra solo perché c'è molto da fare. Non è un nuovo modello: è un regolamento di orchestrazione agganciato a DSH più un'interfaccia di configurazione. In concreto fa dieci cose:

**1. Trim automatico del contesto: la sessione si allunga, il costo resta piatto.** Un `/compact` manuale ti fa aspettare, perde dettagli e buca la cache di prompt del fornitore. Il motore di trim automatizza tutto questo: le parti già digerite della conversazione vengono ripiegate in riassunti deterministici e compatti ai confini di inattività (a scriverli pensa un side model; sotto pressione d'emergenza il ripiegamento è meccanico, senza chiamate al modello), e da quel momento ogni richiesta in uscita viene ricostruita dallo stato dei ripiegamenti — i blocchi di riassunto prendono il posto delle parti ripiegate, la coda viva resta parola per parola. Il log di sessione salvato non viene mai riscritto, e nulla tocca lo stream in pieno corso. I ripiegamenti sono solo append e la ricostruzione è deterministica: il prefisso serializzato resta identico al byte tra un ripiegamento e l'altro e la cache del fornitore continua a essere agganciata; ogni fallimento interno ricade in fail-open verso il passaggio trasparente — mai una richiesta malformata. Quattro livelli completamente automatici (crescita / linea di budget / pressione / emergenza), più una modalità advisory in cui è il modello a ripiegare da solo — la meccanica è in fondo, nella sezione «Trim automatico del contesto».

**2. Livello dell'acqua del contesto: le sessioni lunghe non esplodono.** A ogni turno conta i token della sessione in tempo reale, e tre soglie inaspriscono a gradini: 80k (soft, regolabile) chiede letture più strette — solo l'ingestion voluminosa di basso valore può essere delegata, mai perché la pressione è alta; 130k (hard) stringe il budget di lettura per singola chiamata e spinge verso la chiusura; 200k (force) avvia l'handover automatico — scrittura del documento di handover (il log di sessione append-only è la copia completa), contesto compattato, sessione risvegliata per continuare: il task non si interrompe. Nemmeno i subagent in background ancora in corsa al momento del passaggio si perdono: id, descrizione del task e percorso del report finiscono nel documento di handover, così la sessione ripresa sa dove raccogliere i report invece di ri-assegnare lo stesso lavoro; ogni subagent inviato porta inoltre con sé un tetto massimo indipendente e, raggiunto il limite, esce dopo aver scritto il riepilogo HANDOFF. Il livello legge la vista dopo il trim — ciò che il modello vede davvero —, così una sessione molto ripiegata non resta più inchiodata sulle soglie alte. Senza motore di piegatura (trim disattivato o sola misurazione) la scala non si applica così com'è, ma si ricava dagli stessi tre valori — force e hard conservano ciascuno il 90% del proprio valore (hard mai sopra la soglia force derivata), soft è il primo tra il valore soft e inizio sessione + 20k (`wmNoFoldTiers` = `derive`; `inherit` usa i valori così come scritti) — e le soglie soft e hard rilasciano un permesso di dispatch ristretto: una sottoattività autosufficiente che richieda più passaggi di strumenti, o una lettura il cui output grezzo è grande, può ora essere delegata, mentre lettura del percorso critico, decisioni e verifica restano in mano. Con il piegamento attivo queste soglie non portano altro testo di dispatch oltre quella clausola ristretta. Se l'automatismo non ti torna: `/ctx-pause` ferma tutte le azioni (la misurazione continua), `/ctx-resume` ripristina in qualsiasi momento — e dopo un riavvio torna anche da solo; `/ctx-handover` avvia su richiesta lo stesso handover, senza aspettare il tetto. Un subagent che rientra alla sua soglia passa il compito — non è mai la fine del lavoro: il contesto della sessione padre porta una riga di runtime che nomina il subagent, cosa ha stabilito e cosa resta, con il tag esatto per il prossimo dispatch, e la dottrina fa della continuazione un dovere. La continuazione è per impostazione predefinita un subagent nuovo di zecca (lo stesso solo mentre la piegatura è attiva e il suo contesto sta a o sotto la sua soglia soft); tre continuazioni di fila senza che il resto si restringa fermano la riga e chiedono all'utente. Con la piegatura attiva, le soglie soft e hard del subagent tacciono — il motore di piegatura gestisce il contesto — e ogni risultato di lettura ha un tetto tutto suo (`wmFoldReadCapTokens`, 8000 token): un `read` / `glob` / `grep` troppo grande viene troncato al tetto con un avviso che indica il prossimo `offset` / `limit`; la lettura continua nello stesso turno e nulla viene rifiutato, `bash` conta ma non viene mai troncato.

**3. Instradamento per intent: arriva il messaggio, il modello prende il suo posto.** Scegli «Auto (instradamento per intent)» per la sessione e ogni messaggio dell'utente viene prima tipizzato da un piccolo modello classificatore, che lo fa atterrare sul candidato più adatto — ogni candidato porta una nota di capacità di una riga a orientare la scelta. La decisione è bloccata per il turno: se la fiducia manca o la finestra di cache è ancora aperta, resta il modello corrente (la sua cache di prompt continua a rendere); si passa solo quando la fiducia è bastevole o il modello corrente non è tra i candidati. Il passaggio avviene in silenzio al livello di chiamata — nessun rumore di «modello cambiato» nella sessione — mentre un chip sopra la casella di input mostra in diretta rotta e fiducia. Come classificatore valgono sia i piccoli modelli di decisione sia i modelli di chat generici; candidati, soglie e finestra di cache sono sempre a una pagina di impostazioni di distanza.

**4. Modalità Agent Teams: dal lavoro solitario alla squadra.** Attiva di default: la dottrina di squadra è attiva appena installato; per tornare al dispatch leggero via subagent basta disattivarla. Nella pagina delle impostazioni, due interruttori indipendenti: **Modalità Agent Teams** — una volta attivata, inietta la dottrina di squadra (orchestrazione self-first: il lavoro resta di default in questa sessione e si delega solo per igiene del contesto o per una seconda prospettiva + verifica a livelli + disciplina del task board condiviso) e abilita automaticamente gli Agent Teams di DSH: il modello principale può arruolare compagni permanenti (`spawn_teammate`), assegnare lavori al task board condiviso (`team_task_*`) e scambiarsi messaggi con loro. Quando formare la squadra segue una disciplina precisa: ogni turno viene valutato contro tre tag strutturali di vincolo — sotto-task parallelizzabili, confini di permessi, lacune di competenze — e con almeno due attivi la precondizione strutturale per una squadra permanente è soddisfatta — decidere se delegare resta compito della regola self-first, e quando si delega la squadra è il canale preferito; altrimenti il dispatch via subagent resta la via predefinita quando una delega è giustificata e la squadra si forma solo su richiesta esplicita; il peso del compito, il volume di lettura e la pressione di contesto non sono mai motivi per delegare. Ri-spegnendo l'interruttore, le clausole di squadra spariscono senza residui, e gli strumenti di squadra nelle sessioni in corso non vengono ritirati. **Sincronizzazione della whitelist dei modelli per i subagent** — DSH ha una whitelist di autorizzazione «Consenti agli agenti di scegliere i modelli per i subagent»: le route scelte nei pool ma non autorizzate vengono rifiutate se il modello principale le nomina esplicitamente (in modalità squadra, vengono marcate con ⚠). Con questo interruttore attivo, l'unione dei sei pool viene scritta in un colpo solo in quella whitelist — niente configurazione doppia: switchman è l'unica fonte di verità. La whitelist scatta come snapshot alla «nuova sessione»: la sincronizzazione vale solo per le sessioni aperte dopo.

**5. Sei pool di dispatch: a ogni lavoro il suo modello.** La corsia si sceglie prima per categoria di compito — ciò che contiene una corsia non decide mai quale corsia scegliere: economy (output voluminoso tollerante agli errori, dove il poco costoso basta), mechanical (lavoro governato da regole con una soglia di correttezza — codemod, migrazioni, scaffolding, generazione di test, ricerche scriptate), main (sottoattività autosufficienti che richiedono giudizio), hard (un secondo parere su una decisione che hai già, da un altro modello — mai «è pesante, passa la mano»), vision (solo quando il modello della sessione non può leggere l'input), review (critica di un artefatto: revisione indipendente o revisione avversaria). Le categorie si applicano solo a un dispatch che la regola self-first già giustifica, quindi non aggiungono motivo per delegare. Nella pagina delle impostazioni spunti i candidati, ordini le priorità (con fasce opzionali S/A/B/C) e fichi un reasoning effort per ogni route — il menu a tendina elenca i livelli che quel modello supporta davvero, non tre livelli generici. A ogni turno il prompt del modello principale viaggia con il blocco `[SWITCHMAN:POOLS]` — le categorie delle corsie più la tua tabella ordinata —, e il modello principale sceglie prima la corsia, poi prende le voci di quella corsia nell'ordine in cui sono elencate. La modalità di esecuzione ha tre stati: off / advice / enforce (enforce = i modelli fuori pool vengono rifiutati sul posto).

**6. Preferenze linguistiche: chiede una volta, ricorda per sempre.** Un menu a tendina per ciascuna delle tre lingue — risposte, commenti nel codice, documenti — con ambito a scelta globale o per progetto (`.switchman/lang.json`). Puoi anche non impostarlo: al primo utilizzo ti viene chiesto una volta, nella lingua dell'interfaccia DSH, e da lì in poi ogni sessione lo rispetta da sé.

**7. Lingua dell'interfaccia: il plugin parla anche la tua lingua.** In cima alla pagina delle impostazioni arriva una nuova sezione «Interfaccia» con un menu a tendina «Lingua dell'interfaccia» (chiave di impostazione `uiLocale`): Automatico (segue la lingua dell'app DeepSeek Harness; cinese semplificato di fabbrica) o una qualsiasi delle lingue dell'interfaccia del plugin, sempre mostrata con il suo endonimo, mai tradotta. Cambia solo l'interfaccia del plugin stesso — il badge nell'intestazione, il pannello home e la pagina delle impostazioni —, non la lingua dell'app DSH: l'anteprima è immediata, senza riavvio; il salvataggio ricorda la scelta; il prossimo avvio la ripristina; ogni errore ricade sulla lingua dell'app; e tutti i dizionari viaggiano nel bundle, nessun download.

**8. Verifica a livelli: finita la modifica, si controlla.** Ogni modifica viene verificata nella sessione che l'ha scritta; una che tocchi logica centrale / sicurezza / coerenza dei dati, o che arrivi a codice che quella sessione non ha letto, va a un tester per la verifica, e una oltre 300 righe o che tocchi quella logica passa in più a un reviewer con revisione indipendente. Il modello del reviewer si sceglie ancorandolo a quello dell'«agente che ha scritto il diff», evitandolo per quanto possibile; se nel pool proprio non si riesce, la conclusione dichiara DOWNGRADED. Basta dire «non usare le squadre» e torna subito a lavorare da solo.

**9. `/vision`: anche i modelli solo testo trattano le immagini.** Quando il modello principale non sa leggere le immagini, DSH rifiuta al varco i messaggi che le contengono. Alleghi l'immagine e digiti `/vision dov'è l'errore in questa immagine`: l'immagine viene affidata alla lettura di un modello del pool multimodale, e la conclusione torna nella sessione corrente. Sopra la casella di input compare in anticipo l'avviso «il modello corrente non supporta la lettura delle immagini»; se un invio diretto dell'immagine viene rifiutato, il messaggio viene riscritto una volta in `/vision` e reinviato da solo, senza dover rifare tutto a mano; senza pool multimodale configurato, il comando rifiuta e indica come configurarlo.

**10. Feedback correttivo per le modifiche fallite: la modifica che fallisce si spiega da sola.** Quando una sostituzione letterale (`edit` / `str_replace_editor`) fallisce con «old_str non trovato» o «corrispondenze multiple», il plugin diagnostica il file sul posto (sola lettura, non scrive mai), intercetta l'errore nativo e lo sostituisce con un feedback autocorrettivo: se il old_str manca davvero (il file è cambiato dopo la lettura) o se lo hanno ingannato spazi di fine riga / deriva di indentazione (con l'ancora esatta per correggere); nelle corrispondenze multiple ogni occorrenza è citata con numero di riga ed estratti delimitati; lo strumento `edit` riceve anche il suggerimento `replace_all`; dopo il terzo fallimento dello stesso tipo sullo stesso file si aggiunge la riga «cambia strategia». Attivo per impostazione predefinita (`editFeedbackEnabled`); la diagnostica è best-effort — qualsiasi errore interno lascia passare l'errore nativo intatto.

Un solo modello? Vale comunque la pena installarlo — trim automatico, controllo del livello dell'acqua e verifica a livelli non guardano a quanti modelli hai, e ne giovancono allo stesso modo le sessioni lunghe con un modello unico. L'instradamento per intent ha senso solo con più candidati modello: lascialo spento finché la squadra non si allarga.

## Skill incluse

- **db-query** — verifica in sola lettura su MySQL/Redis: esegui SQL per controllare record, chiavi di cache / TTL, coerenza tra store. Rifiuta ogni scrittura. Inizializzazione al primo uso (vedi sotto).
- **git-commit-message** — testo di commit conforme alle convenzioni. Solo testo; non tocca mai git.
- **requirement-docs** — un'unica specifica per requisiti / PRD / documenti di design, archiviata in `docs/requirements-and-design/`.
- **sharp-review** — revisione avversaria di un'idea, un piano, un design o una decisione: inquadramento delle premesse, debolezze reali (al massimo 5, mai riempite) con evidenza e correzione più economica, percorsi alternativi, pre-mortem e verdetto «procedere / correggere una cosa e procedere / fermarsi». Si carica solo su richiesta; non per i diff di codice.
- **advisory-modes** — cinque modelli di pensiero su richiesta con struttura di output fissa: chiarire prima, pianificare a ritroso dall'obiettivo, sguardo dell'esperto, tabella di decisione, estrarre dal materiale. Si carica solo quando ne nomini uno; mai comportamento predefinito.

## Avvio rapido

**Requisito**: DSH 0.4.0-rc.1 o successivo (`engines.dsh` = `>=0.4.0-rc.1`; le pre-release contano). Su un runtime più vecchio il gestore plugin segnala l'intervallo come requisito non soddisfatto e blocca installazione e attivazione — nessuna versione successiva alla 1.18.0 si installa lì.

1. **Installa** — da qualsiasi sessione agent, o dal gestore plugin Web:

   ```
   plugin_manager: install_bundle  target=dsh-switchman
   ```

   oppure da un checkout locale (link; riesegui `remove_bundle` + `install_bundle` dopo aver fatto pull delle modifiche):

   ```
   plugin_manager: install_bundle  target=/path/to/dsh-switchman
   ```

   oppure da un terminale tramite la CLI `dsh` — scegli il profilo che corrisponde a come esegui DSH:

   ```bash
   dsh plugin --profile web add dsh-switchman      # Web GUI
   dsh plugin --profile desktop add dsh-switchman   # app desktop
   ```

2. **Riavvia DSH** — chiudi completamente l'app e riaprila (ricaricare la pagina non basta), così la tabella dei moduli client rileva il bundle.

3. **Configura** — Impostazioni → dsh-switchman, oppure la voce «Switchman» nella barra laterale della home. La configurazione sta tutta in una pagina; eccola — un giro dall'alto in basso e hai finito:

   Ogni scheda è compressa; apri quella che stai configurando per vederne la schermata e le note.

   <details>
   <summary>Generale</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «Generale»](docs/assets/tabs/general-it.png)

   - **Interfaccia** — la lingua dell'interfaccia del plugin stesso. Nella schermata è selezionato «Italiano»: è l'anteprima immediata, l'intera pagina cambia all'istante; per predefinito c'è il cinese semplificato (`uiLocale` = `zh`); «Automatico» segue la lingua dell'app DSH. La scelta viene ricordata al salvataggio, e puoi tornare a «Automatico» quando vuoi.
   - **Lingua** — la lingua di ciò che produce l'agente. L'ambito nella schermata è «Globale (questo profilo)» (si può anche per progetto, ognuno legge il proprio `.switchman/lang.json`); i tre menu a tendina risposte / commenti nel codice / documenti sono tutti fissati su «Italiano (it)», ciascuno con la riga di stato «Attuale: …» sotto. Puoi anche non impostarli: al primo uso viene chiesto una volta e ricordato.

   </details>

   <details>
   <summary>Istruzioni</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «Istruzioni»](docs/assets/tabs/instructions-it.png)

   - **Istruzioni** — tre campi Markdown: il testo da inserire prima del prompt di sistema, dopo di esso e prima del primo messaggio utente (il campo di livello utente usato dai preset di prompt completo). Le nuove sessioni congelano il testo attuale; il piegamento di Switchman lo protegge, ma la compattazione nativa di DSH può comunque riscriverlo.

   </details>

   <details>
   <summary>Dispatch</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «Dispatch»](docs/assets/tabs/dispatch-it.png)

   - **Pool di dispatch** — sei schede in una sola colonna: leggero / meccanico / principale / alta difficoltà / multimodale / revisione. In ogni scheda si spuntano i candidati raggruppati per provider; spunta «ordine manuale» e diventa una lista di priorità numerata da riordinare con ↑ ↓ ✕; accanto a ogni route puoi fichare il reasoning effort (predefinito «segui la corsia»). La riga di riepilogo in alto si aggiorna in tempo reale; nella schermata: «4/6 pool impostati · 14 classificati · modalità Advice».
   - **Classifica di capacità + modalità di esecuzione** — l'unione dei modelli scelti nei sei pool, ordinata per capacità con i più forti davanti (nella schermata glm-5.3 ancorato in S e glm-5.3-flash ancorato in A); si può riordinare e ridurre; la modalità di esecuzione va da advice / enforce (enforce = i modelli fuori pool vengono rifiutati sul posto).

   </details>

   <details>
   <summary>Intent</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «Intent»](docs/assets/tabs/intent-it.png)

   - **Instradamento per intent** — l'interruttore principale, la route del piccolo modello classificatore, il tipo di classificatore (chat / systemone), la lista di candidati indipendente (ciascuno con la sua nota di capacità), finestra di cache / soglia di confidenza / timeout / budget di cronologia e un modello di fallback facoltativo. Attivandolo, il selettore dei modelli guadagna la voce localizzata «Automatico (instradamento per intent)» e sopra la casella di input compare la chip con il modello di instradamento e la confidenza.

   </details>

   <details>
   <summary>Vincoli</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «Vincoli»](docs/assets/tabs/constraints-it.png)

   - **Vincoli** — il livello consulenziale P0: la riga di tag `[SWITCHMAN:CONSTRAINTS]` con la tabella delle skill annotate, la directory del registro delle skill (predefinita `<cwd>/.dsh-switchman/skills/`), i blocchi `[SWITCHMAN:POOLS-FEEDBACK]` e `[SWITCHMAN:POOLS-DIFF]`, l'osservabilità dei risultati di dispatch e il feedback correttivo in caso di edit fallito. Solo consulenza: il comportamento di dispatch non cambia.

   </details>

   <details>
   <summary>Livello</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «Livello»](docs/assets/tabs/watermark-it.png)

   - **Livello dell'acqua del contesto** — le tre soglie (nella schermata 80000 / 130000 / 200000), il budget di lettura per singola chiamata (3500), il comportamento della soglia hard (passa con limitazione / blocca), l'interruttore dell'handover automatico, il tetto indipendente dei subagent e il selettore «Soglie senza piegatura» (`wmNoFoldTiers`: deriva dai valori sopra — l'impostazione predefinita — oppure usali invariati): tutto in quest'area. Una riga di comandi in fondo: `/ctx-pause` sospende gli interventi · `/ctx-resume` li riprende · `/ctx-handover` scrive il documento e passa le consegne subito (guida la sessione fino al confine di inattività prima di compattare: il risultato può richiedere alcuni minuti). Con la piegatura attiva, il **tetto di lettura in modalità piegatura** (`wmFoldReadCapTokens`, 8000) limita ciò che un singolo risultato di `read` / `glob` / `grep` può restituire — un risultato troppo grande viene troncato con un avviso, le letture successive del turno proseguono (`bash` è contato ma mai troncato).

   </details>

   <details>
   <summary>Trim</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «Trim»](docs/assets/tabs/trim-it.png)

   - **Trim del contesto** — la modalità di trim e l'interruttore di trim automatico, il piegamento a scala (T1 / T2 / T3), la compressione in base al budget, l'intenzione di attività protetta, le soglie di crescita / incremento / pressione / emergenza, i modelli di riepilogo e di riserva per il piegamento, e il log di debug.

   </details>

   <details>
   <summary>Agent Teams</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «Agent Teams»](docs/assets/tabs/teams-it.png)

   - **Squadra di agenti** — i due interruttori, modalità squadra e sincronizzazione della whitelist, partono accesi; nella schermata sono accesi, con sotto una riga di stato della sincronizzazione.

   </details>

   <details>
   <summary>MCP</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «MCP»](docs/assets/tabs/mcp-it.png)

   - **MCP** — il gestore MCP di DSH: ogni server disponibile per questo profilo, con azioni per testare, riavviare, modificare e rimuovere, più un modulo per aggiungerne uno. Le modifiche di questa scheda si salvano e hanno effetto subito.

   </details>

   <details>
   <summary>Skill</summary>

   ![Pagina di configurazione di dsh-switchman, scheda «Skill»](docs/assets/tabs/skills-it.png)

   - **Skill** — le skill che DSH legge dalle directory native (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`); quelle integrate (`advisory-modes`, `sharp-review`) sono contrassegnate. Attiva, modifica, elimina o crea una skill sul posto.

   </details>
    <details>
    <summary>Memoria</summary>

    ![La pagina delle impostazioni di dsh-switchman, scheda Memoria](docs/assets/tabs/memory-it.png)

    - **Memoria** — i tre interruttori in alto (attiva, scritture dell’agente, limite dell’indice) si salvano con la pagina; il gestore di memoria qui sotto elenca i ricordi di un progetto in tre viste (archiviati, da archiviare, cestino) con fissa / modifica / dimentica, selezione e elaborazione in blocco, un modulo di creazione che **Nuovo ricordo** apre accanto alle viste e che si richiude dopo un salvataggio (un ricordo creato lì è archiviato subito), e salva da sé. Il selettore di progetto mostra per ogni livello il numero di memorie **da archiviare** e segnala accanto, in modo evidente, le memorie in attesa; il selettore **lingua delle memorie** accanto fissa la lingua in cui sono scritte le voci nuove (impostazione globale predefinita, ogni progetto può sostituirla); finché la pagina ha modifiche non salvate, la voce **Switchman** della barra laterale mostra un punto rosso.

     </details>

     <details>
     <summary>Cartelle del progetto</summary>

     ![La pagina delle impostazioni di dsh-switchman, scheda Cartelle del progetto](docs/assets/tabs/projects-it.png)

     - **Cartelle del progetto** — l’interruttore in alto si salva con la pagina; il gestore sottostante elenca per ogni workspace la directory principale, le cartelle associate e il livello di accesso di ciascuna (Sola lettura / Modificabile). Consente di aggiungere cartelle a ogni workspace con «Aggiungi cartella» (selettore di directory nativo) e gestirle tramite il menu del livello e «Rimuovi»; le modifiche si salvano subito.

     </details>

 4. **Verifica** — nell'intestazione della sessione compare il badge ⚡ «Delega autonoma» (accanto, il ◇ mostra il modello della sessione in corso); oppure chiedi direttamente al modello «qual è il titolo dell'ultima sezione del tuo system prompt?» — la risposta dovrebbe menzionare la dottrina dsh-switchman.

**Inizializzazione di db-query al primo uso** (le dipendenze degli script vivono nella directory della skill, senza sporcare il progetto):

```bash
bash <install-dir>/skills/db-query/scripts/setup.sh
```

**Consigli sulla scelta del classificatore:** per far girare il modello di decisione in locale, la scelta consigliata è servire `d3:4b-mxfp8` con Ollama: imposta il tipo di classificatore su «endpoint di decisione (systemone)», compila l'endpoint con `http://127.0.0.1:11434/v1/systemone` e indica `d3:4b-mxfp8` come nome del modello. Con il classificatore di chat del catalogo LLM, meglio un piccolo modello cloud, o un piccolo modello locale senza capacità di pensiero (ragionamento): disattivare il pensiero riduce insieme la latenza e il tasso di fallimenti per timeout di classificazione.

## Configurazione predefinita

Questi sono tutti i valori così come si presentano dopo una nuova installazione (fonte autorevole: lo schema zod in `host/config.js`).

**Interfaccia e lingue**: `uiLocale` = `zh` (cinese semplificato; `auto` segue la lingua dell'app DSH); `langScope` = `project`; `langConversation` = `zh-CN`; `langComments/Docs` = vuote (impostazione predefinita; se svuotato, una domanda fatta una volta alla prima sessione, poi ricordata; la lingua di commenti e documenti segue quella della conversazione).

**Pool di dispatch**: le sei corsie (economy/mechanical/main/hard/vision/review) partono senza candidati (= i modelli predefiniti del sistema, nessuna interferenza); ordine manuale ed effort fissato spenti/vuoti; `dispatchEnforce` = `advice` (solo consiglio, niente di imposto).

**Livello dell'acqua del contesto**: soft `80000` / hard `130000` / force `200000` token; budget di lettura per singola chiamata `3500`; comportamento oltre budget `cap` (tronca con avviso); `wmAutoHandover` = attivo (a force, scrittura del documento di handover + compattazione automatiche); il tetto massimo dei subagent = attivo (200k condivisi); senza un motore di piegatura le tre soglie si derivano da questi valori — force × 0.9, hard = il 90% di hard (mai sopra la soglia force derivata), soft = min(soft, inizio sessione + 20k) — si anticipano soltanto, mai si ritardano (`wmNoFoldTiers` = `derive`; `inherit` usa i valori così come scritti). Con la piegatura attiva, le soglie soft/hard del subagent tacciono e il tetto di lettura per risultato `wmFoldReadCapTokens` = `8000` token si applica a `read` / `glob` / `grep` (un risultato troppo grande viene troncato al tetto con un avviso che indica il prossimo `offset` / `limit`; più avanti nel turno nulla viene rifiutato; `bash` contato, mai troncato). Continuazione dell'handover: un HANDOFF `partial` da un subagent apre un promemoria di runtime nella sessione padre finché un subagent di continuazione non parte davvero (un dispatch che DSH rifiuta lo lascia lì) o non inizia un turno dell'utente; tre continuazioni di fila senza che il resto si veda restringere — un elenco non dettagliato non lo mostra mai → STOP e chiedere all'utente, e un turno dell'utente azzera quel contatore.

**Agent Teams**: `teamsMode` = acceso; `syncWhitelist` = acceso (i due interruttori sono indipendenti tra loro).

**Feedback per modifiche fallite**: `editFeedbackEnabled` = acceso (riscrive con diagnostica di sola lettura i fallimenti nativi degli strumenti di modifica; spento, gli errori nativi passano intatti).

**Instradamento per intent** (non disponibile per predefinito; servono classificatore + almeno un candidato + l'interruttore principale): `intentEnabled` = spento (spento, la voce Auto resta nascosta e le sessioni che l'avevano già scelta percorrono la catena di fallback); route del classificatore non impostata; tipo di classificatore `chat`; lista dei candidati vuota (le categorie preinstallate entrano nell'instradamento solo con un modello assegnato); finestra di cache `300` s / soglia di confidenza del cambio `80` / timeout di classificazione `60000` ms; cronologia di `6` messaggi / `1200` caratteri; `intentFallbackRoute` facoltativa non impostata, con il proprio effort al predefinito del modello se configurata più avanti; `intentContextWindow` = `250000`.

**Trim del contesto**: `trimEnabled` = acceso; `trimMode` = `auto` (avvisi + strumenti di piegatura + fold automatici al confine di inattività: crescita / linea di budget / pressione / emergenza); cancello di crescita `22500` + incremento `55000` token; linea di budget attiva (obiettivo di compressione = corrente × `0.5`, limitata dal budget del pool); pressione `45%` / emergenza `90%`; avvisi advisory `50%` / `80%`; coda protetta `6` messaggi; tetto di cadenza dei fold `30` all'ora; modello secondario non impostato (segue provider/modello della sessione, non l'effort della chiamata di sessione); senza un pin di effort esplicito si usa il livello di ragionamento più basso abilitato dai metadati del modello, si sceglie `off` per i modelli a solo interruttore, e si omette l'effort quando il ragionamento non è supportato o i metadati non sono disponibili (predefinito del modello). La distillazione a scala condivide quella route e quella politica; una route fold-fallback configurata ha un pin di effort indipendente con lo stesso predefinito in base al modello. **Piegatura a scala attiva** — T2 distilla i riassunti T1 accumulati (massa di 8000 token, ≥3 blocchi), T3 distilla T2 (massa di 6000 token, ≥2 blocchi); il motore non mostra mai al modello un livello dell'acqua, una percentuale o un numero di avanzamento — dettagli nella sezione «Trim automatico del contesto» più sotto e in [docs/ladder-fold.md](./docs/ladder-fold.md).

**Note di serie**: ① l'instradamento per intent non disponibile di serie è una scelta voluta — tre passi per attivarlo (classificatore, candidati, interruttore); ② la finestra effettiva di Auto vale di serie 250000 — la barriera di sicurezza garantisce 0.8×finestra ≥ force (200000), così la linea di compattazione del cuore (200000) coincide con la linea di consegna morbida (200000); ③ di serie la cosa più percettibile è il terzetto di soglie: 80k restringe le letture / 130k stringe la lettura / 200k consegna da sola (documento + compattazione) — senza alcuna impostazione.

## Memoria

Impostazioni → dsh-switchman → scheda **Memoria** (attivata per impostazione predefinita: `memoryEnabled`) dà al modello una memoria durevole basata su file. I ricordi sono file Markdown con frontmatter YAML sotto `<DSH_HOME>/.dsh-switchman/memory/` — `projects/global/` per ciò che vale ovunque e `projects/<key>/` per progetto, dove la chiave è il nome della directory del repository più un hash corto della sua directory common di Git (i worktree collegati condividono un progetto; fuori da un repository si usa la directory di sessione). Ognuno ha un nome, un tipo (`user`, `feedback`, `project`, `reference`, `other`), una descrizione su una riga e un contenuto di al massimo 4 KB. Finché la funzione è attiva, ogni passo porta un indice breve dei ricordi del progetto corrente e globali — nome, descrizione, tipo, origine e data, al massimo `memoryInjectMax` righe (predefinito `12`, `0` = nessuna) — e il modello legge o scrive su richiesta con `sw_memory_get`, `sw_memory_list`, `sw_memory_save` e `sw_memory_forget`: al massimo cinque salvataggi per sessione, e il contenuto che sembra un segreto viene rifiutato su ogni via di scrittura. Con `memoryAgentWrite` disattivato la memoria è in sola lettura per l’agente e solo questa scheda modifica.

Il **gestore di memoria** della scheda elenca i ricordi di un progetto in tre viste — **Archiviati** (ciò che il modello vede), **Da archiviare** (salvato ma non iniettato: ciò che scrive il modello arriva qui e entra nell’indice solo quando viene archiviato da questa scheda, o quando una sessione *successiva* salva di nuovo la stessa voce; risalvarla nella stessa sessione non conta) e il **cestino** — con una casella per riga: clicca un nome per leggere il contenuto, **Fissa** / **Modifica** / **Dimentica** dalla riga — dimenticare richiede un secondo clic e sposta la voce nel **cestino**, dove viene ripristinata o eliminata definitivamente — e creane di nuovi con **Nuovo ricordo** accanto alle viste: il modulo si apre su richiesta, si richiude dopo un salvataggio e un ricordo creato lì è archiviato subito (non fissato). Seleziona più righe e la barra di blocco le gestisce insieme — archivia, disarchivia, fissa, dimentica, ripristina o elimina definitivamente; dimenticare ed eliminare in blocco chiedono un secondo clic, e ogni richiesta porta il timbro di conflitto della propria riga. **Modifica** apre anche la cronologia conservata (le ultime cinque versioni); un salvataggio che ha corso con un altro scrittore viene rifiutato come conflitto invece di sovrascrivere. Ogni modifica si salva da sé e non sporca mai il salvataggio della pagina. Nuove route sotto `/api/dsh-switchman/memory`: `projects`, `trash` e `history` (`GET`), la collezione e `status` (`POST`), `item` (`GET` / `PUT` / `DELETE`), `restore` e `purge` (`POST`). `language` (`GET` / `PUT`) legge e imposta la lingua di un livello. I numeri del selettore vengono da `projects`: ogni riga porta `inbox` (voci non ancora archiviate), `memoryLanguage` (l’impostazione del livello: `""` non impostata, `auto` = decide il modello, oppure un codice della lista consentita) ed `effectiveLanguage` (ciò che vale per il livello: la propria impostazione, altrimenti quella globale; `""` = decide il modello). L’impostazione è una preferenza e non un contenuto — senza timbro, vince l’ultima scrittura — ed è iniettata come una riga nel contesto di coda, così la testa statica resta stabile byte per byte.

## Cartelle del progetto

Impostazioni → dsh-switchman → scheda **Cartelle del progetto** (attivata per impostazione predefinita: `projectFoldersEnabled`) permette al modello di conoscere le directory effettivamente comprese in un workspace. Un workspace DSH ha una directory principale, ma un progetto spesso si estende su più repository — il frontend qui, l’API là, un pacchetto condiviso altrove. Associa queste cartelle al workspace e assegna a ciascuna un livello di accesso:

- **Sola lettura** — il modello vede e può leggere la cartella in ogni sessione; al suo interno `edit`, `write`, `str_replace_editor`, `apply_patch` e `ssh_download` vengono rifiutati e i comandi non possono usarla come directory di lavoro.
- **Modificabile** — oltre alla sola lettura, consente di scrivere: la cartella viene registrata come radice scrivibile della sandbox di sessione (e registrata di nuovo dopo una ripresa o un fork) e i comandi possono essere eseguiti da essa (`workdir` dello strumento shell e directory di lavoro di un nuovo terminale).

Da quel momento ogni sessione include una breve riga `[SWITCHMAN:PROJECT-FOLDERS]` con la directory principale e il livello di ogni cartella; anche i subagent la ereditano. L’interruttore si salva con la pagina, mentre l’elenco sottostante si salva da sé — **Aggiungi cartella** apre il selettore di directory nativo (una cartella uguale alla directory principale o che la contiene viene rifiutata), mentre il menu dei livelli e **Rimuovi** scrivono subito. Se un’altra scheda ha modificato l’elenco nel frattempo, questo viene ricaricato invece di essere sovrascritto. Le cartelle aggiunte direttamente da DSH al workspace (risorse d’ambiente 0.4) sono indicate come **Modificabile** solo ai fini della consapevolezza (DSH le collega da solo; il loro livello non si modifica qui). Il badge **Cartelle del progetto · N** nell’intestazione della sessione mostra le cartelle della sessione aperta (passaci sopra per vedere percorsi e livelli) e apre questa scheda.

Limiti noti: i due livelli si basano sulle radici scrivibili tutto o niente di DSH e sulle protezioni proprie del plugin, quindi `cd <folder> && …` nel testo di un comando, una redirezione della shell o un `tee` nella cartella, l’accesso grezzo al file system da `cua_run_code` e il confinamento dei processi Windows non vengono bloccati al livello **Sola lettura**; gli strumenti MCP o di plugin sconosciuti restano fuori dalla protezione; le sessioni per cui l’host imposta una propria directory di lavoro non ricevono né permessi né protezioni.

## Skill

«Impostazioni → dsh-switchman → **Skill**» elenca le skill delle directory native (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`) — lette direttamente dal disco, così una skill aggiunta ovunque compare subito — oltre alle skill che il registro globale risolve e a quelle incluse in dsh-switchman — tutte scoperte automaticamente, nulla va registrato a mano. Ogni riga ha un interruttore: una skill del filesystem si spegne scrivendo `disable-model-invocation` / `user-invocable` nel suo frontmatter (riattivarla ripristina ciò che il file conteneva; un interruttore scritto a mano non viene mai rimosso), una skill inclusa in dsh-switchman si alterna dalle impostazioni del plugin; il registro raccoglie da solo la modifica, quindi vale senza riavvio. **Le skill incluse in dsh-switchman sono contrassegnate e si possono solo accendere o spegnere, mai eliminare.** Una skill che un plugin registra nel registro globale, o che vive in un posto di sola lettura (un pacchetto, il bundle dell'app, `.system`), è elencata con il motivo del blocco e non può essere cambiata qui. Le skill che un preset di agente aggiunge per conto suo — la sua directory di skill inclusa e i plugin al suo interno, come `office` o `computer-use` — appartengono alle sessioni di quel preset e non sono elencate qui.

Fare clic sul nome di una skill per leggerne descrizione, quando usarla, provider, file, chi può invocarla e corpo. Una skill propria (sotto una directory skills in cui si può scrivere) si può **modificare** (descrizione e corpo; ogni altra chiave del frontmatter resta com'è) o **eliminare** (il pulsante chiede un secondo clic) dalla sua riga. **Le nuove skill si creano nel modulo sotto l'elenco**: un nome in lettere minuscole, cifre e trattini semplici, una descrizione e il corpo Markdown; viene salvata come `~/.dsh/skills/<nome>/SKILL.md` e sale subito nell'elenco. **Rileggi** rilegge il registro. Ogni modifica si salva da sola e non sporca mai il salvataggio a livello di pagina. Nuove rotte sotto `/api/dsh-switchman/`: `skills` (GET), `skills-toggle`, `skills-create`, `skills-update`, `skills-delete`.

## Server MCP

Impostazioni → dsh-switchman → scheda **MCP** gestisce i server MCP di DSH: la stessa lista posseduta dal `mcp-manager` nativo (trasporti stdio e streamable-HTTP, ambiente, header, timeout, caricamento dei tool), così i server restano visibili nelle impostazioni native e continuano a girare quando si salvano altre schede. La scheda salva da sola: il suo pulsante **Salva** scrive solo questa lista, le modifiche non salvate non entrano mai nel salvataggio della pagina e un punto sulla scheda le segnala. **Prova** verifica un server direttamente dal modulo senza salvarlo (la bozza viene validata e avviata; il risultato elenca i tool o il motivo dell'errore), un server salvato può essere **Riavviato** sul posto e il badge di stato segue lo stato live del gestore. I nomi devono corrispondere a `[A-Za-z0-9_-]{1,32}`; se al salvataggio la lista era cambiata altrove, viene segnalato il conflitto con la lista attuale invece di sovrascriverla.

La scheda si apre con un **inventario di tutti i server MCP dichiarati da questo profilo** — configurazione del gestore, righe `@deepseek-ai/dsh-mcp-manager/server` e server registrati dai plugin — ognuno con la sua origine e lo stato in tempo reale. Una voce di configurazione si disattiva, si modifica in un modulo in linea o si elimina dalla sua riga; ogni modifica viene salvata subito per conto propria dietro la stessa barriera di conflitto. Una riga server si modifica qui, ma si disattiva con il suo campo "disabled" e si elimina solo se il profilo l'ha inserita; un server di un plugin è in sola lettura qui (test e riavvio funzionano, la voce si gestisce dove quel plugin è configurato). **I nuovi server si aggiungono nel modulo sotto il blocco**: una nuova scheda resta lì fino al suo salvataggio, poi sale nell'inventario, dove da allora si modifica. Un server connesso o che ha superato l'ultimo test mostra un segno di spunta verde dopo il nome, uno in errore un punto esclamativo rosso; **Rileggi** rilegge subito l'elenco e indica accanto al pulsante se è riuscito.

## Trim automatico del contesto

Le sessioni lunghe restano economiche: le porzioni di conversazione già consumate vengono ripiegate in riassunti deterministici compatti — in modo del tutto automatico e senza rompere la cache dei prompt del fornitore. A un confine di inattività, il motore di trim (`host/context-trim/`) sceglie le porzioni che valgono un fold, un modello secondario scrive il riassunto (solo sotto pressione di emergenza si ricorre a un fold meccanico senza chiamata al modello secondario) e il fold viene registrato nello stato dei fold della sessione. Da lì in poi ogni richiesta in uscita viene ricostruita da quello stato — i blocchi di riassunto sostituiscono le porzioni ripiegate, la coda viva resta intatta. La sessione memorizzata non viene mai riscritta, e nulla accade a metà stream.

Livelli di automazione (`trimMode`):

- **`off`** — solo misura: il campionamento di uso e hit di cache continua; niente banner, niente fold.
- **`advisory`** — il modello della sessione si ripiega da sé: vengono esposti gli strumenti `ctx_trim_fold` e `ctx_trim_status` più l’intestazione di protocollo. Quando la pressione della sessione raggiunge `trimAdvisoryPercent` della finestra effettiva, il motore aggiunge un sollecito di ripiegamento fissato come suffisso `user/message` alla fine della surface attiva della sessione (non all’intestazione system del dispatch) — ripetuto immediatamente all'escalation a critical e rimosso quando la pressione rientra sotto la linea. Alla linea critica il motore esegue da sé un fold meccanico di soccorso (cooldown di 90 s, `trimCriticalRelief` = acceso).
- **`auto`** (predefinito) — tutto quanto sopra più fold automatici al confine di inattività, su quattro scalini: un cancello di crescita (crescita > `trimGrowthTokens` misurata dal minimo post-ripiegamento dell'ultimo fold — l'ancora che mantiene il cancello armato dopo ripiegamenti confermati su punti alti della view — E un incremento comprimibile contiguo ≥ `trimIncrementTokens`), una linea di budget (`trimBudgetEnabled`, attiva per impostazione predefinita: un tetto assoluto di min(budget del pool, corrente × `compressBudgetRatio`) che sta tra pressione e crescita e condivide il minimo di incremento del cancello, intercettando le view che un fold confermato ha lasciato sopra il budget), uno scalino di pressione (`trimPressurePercent` della finestra di contesto) e uno scalino di emergenza (`trimEmergencyPercent` — un fold meccanico con il proprio raffreddamento).

Le chiavi principali sono qui sotto — l'insieme completo (anche `trimAdvisoryRepeatMs`, `trimLadderEnabled` e le soglie della scala, `trimBudgetEnabled`, `compressBudgetRatio`, `trimProtectTaskIntent`) sta in Impostazioni → dsh-switchman; i valori predefiniti vengono da `host/config.js`:

| Chiave | Predefinito | Significato |
| --- | --- | --- |
| `trimEnabled` | `true` | Interruttore principale. Spento disattiva fold e metriche del tutto (il listener degrada a puro pass-through). |
| `trimMode` | `auto` | `off` solo misura / `advisory` fold guidati dal modello / `auto` fold guidati dal sistema. |
| `trimGrowthTokens` | `22500` | Cancello di crescita: ripiega quando la view in uscita è cresciuta di tanto dall'ultimo fold. |
| `trimIncrementTokens` | `55000` | Compagno del cancello: anche l'incremento comprimibile contiguo deve raggiungere questa taglia. |
| `trimPressurePercent` | `45` | Scalino di pressione: ripiega quando l'uso della view raggiunge questa percentuale della finestra di contesto. |
| `trimEmergencyPercent` | `90` | Scalino di emergenza: fold meccanico forzato (nessuna chiamata al modello secondario) a questa percentuale. |
| `trimAdvisoryPercent` | `50` | Linea di sollecito advisory: a questa percentuale della finestra effettiva il motore invita il modello a ripiegare subito con `ctx_trim_fold` (solo modalità advisory). |
| `trimAdvisoryCriticalPercent` | `80` | Linea critica: attraversarla ripete subito il sollecito (cambio di fascia), e la fascia critica ripete ogni 45 s invece del throttle sulla stessa fascia di 120 s `trimAdvisoryRepeatMs`. |
| `trimWindowTokens` | `0` | Limite di finestra effettivo per il calcolo delle soglie: calcolato su min(finestra del modello, limite). `0` = segue `wmForceTokens`. |
| `trimCriticalRelief` | `true` | Sollievo critico advisory: alla linea critica il motore esegue autonomamente un ripiegamento meccanico (stile emergenza), con cooldown di 90 s. |
| — | — | Le percentuali di trim non sono paragonabili al misuratore di contesto del composer: trim divide l'ultimo prompt pagato (max di view/wire) per la finestra effettiva (limite incluso); il misuratore mostra la proiezione del prossimo prompt sull'intera finestra del modello. |
| `trimProtectedTail` | `6` | Gli ultimi N messaggi non vengono mai ripiegati. |
| `trimMaxFoldsPerHour` | `30` | Tetto di cadenza dei fold per ora mobile per il modello secondario (quelli di emergenza ne sono esenti). |
| `trimSideModel` | non impostata | Route del modello secondario che scrive i riassunti. Vuota = seguire il provider/model della sessione, senza ereditare l'effort della chiamata; anche le ladder distillation usano questa route. L'effort del riepilogo si può fissare separatamente; senza pin, i metadati del modello scelgono il livello reasoning abilitato più basso; per i modelli con solo interruttore on/off, scegliere off. Se reasoning non è supportato o i metadati non sono disponibili, non si invia effort e si mantiene il comportamento predefinito del modello/adattatore. |
| `trimFoldFallbackModel` | non impostata | Route di ripiego quando il modello secondario dei riassunti fallisce; un fold di pressione degrada quindi a meccanico. Vuota = nessun fallback. Il modello di fallback del fold scelto manualmente ha un pin di effort indipendente; senza pin, usa la stessa raccomandazione basata sui metadati del modello di riepilogo e, se mancano metadati, il valore predefinito del modello. Scegli una route con margine su cooldown, risk control e concorrenza. |
| `trimStateDir` | non impostata | Sostituisce la directory dello stato dei fold. Vuota = `<dshHome>/.dsh-switchman/state/trim/`. |
| `surfaceFold` | `true` | Spedisce i fold confermati sulla superficie della sessione (coppia di eventi: misurazione shadow-price + replace `surfaceOp`). OFF mantiene la vista a solo splice. |

**Percorsi di attivazione.** I controlli degli scalini girano al confine di inattività e, come ripiego per gli host dove gli eventi di stato di inattività non sono raggiungibili, dopo ogni completamento del flusso del modello (limitati a una valutazione ogni 60 s per sessione). Ogni decisione — fold e no-op allo stesso modo — viene aggiunta come una riga `key=value` con timestamp a `decisions.log` nella directory dello stato dei fold (vedi `trimStateDir`), dando ai fold una traccia di audit offline; il vocabolario delle righe (`view-applied`, righe di decisione/esito dei fold, `surface-replace`, `surface-replace skipped reason=…`) è catalogato in [docs/context-trim.md](./docs/context-trim.md).

**Verità del filo e stato stazionario.** Le righe di decisione portano `view=<n>` e, una volta arrivata una risposta, `wire=<n>` — il prompt reale del provider (input non in cache + lettura cache + scrittura cache, campionato dall'evento di utilizzo dello stream). La stima della view conta solo l'array di messaggi e legge sempre meno del filo, della misura dell'overhead fisso (misurato ≈ 17.3k: system prompt + schemi degli strumenti + persona), quindi gli scalini di pressione e di emergenza valutano su `max(view, wire)`, e solo `wire` è una lettura della dimensione del prompt. Su una finestra da 150k l'andamento a dente di sega misurato (sessioni reali, valori predefiniti) porta il filo a ≈ 40–44k subito dopo un fold ↔ 64–97.5k al successivo (≈27%–65% della finestra), un fold ogni ~25k di crescita grezza, con il tetto fissato a 97.5k dallo scalino di pressione anziché dalla finestra. Se `view` sale senza che compaia mai una riga `surface-replace`, leggi le righe di salto (`incomplete-seqs`, `no-service`, `compaction-lock`).

**Epoche di compattazione dell'host.** I riferimenti dei fold sono ancorati a id dei messaggi e hash dei contenuti; quando l'host compatta esso stesso la cronologia reinviata, l'intero registro invecchia in un colpo: nessun blocco si localizza, la vista retrocede silenziosamente alla cronologia grezza (fail-open — il registro delle decisioni annota `view-applied applied=0`) e il plugin re-ancora la sua baseline di crescita sulla vista post-compattazione alla richiesta successiva. La compattazione dell'host è quindi lo strato di taglio di ultima istanza; i fold del plugin fanno il lavoro fine all'interno di un'epoca dell'host. Alcuni dispatch consegnano array di richiesta o oggetti opzioni completamente congelati (l'attuale loop d'agente congela in profondità le richieste assemblate); per essi `injectView` riporta l'esito nel registro delle decisioni: `nothing-to-apply` (nessun blocco di fold localizzato — la cronologia grezza È la vista), `in-place`/`swapped` (la vista piegata è partita con la richiesta) oppure `none` (esisteva un fold ma il dispatch congelato non poteva portarlo — sul filo va la cronologia grezza). **La sostituzione di superficie è la via di spedizione quando disponibile** (`surfaceFold`, attivo per impostazione predefinita): al confine seriale `agent/turn-stopping` più una spazzata di inattività, il plugin aggiunge l'evento di misurazione shadow-price in stile host e UNA sostituzione `user/message` che porta `surfaceOp {op:'replace', startSeq, endSeq}` con `sourceEventSeqs` che copre ogni nodo di superficie in ombra — lo stesso meccanismo usato dalla compattazione dell'host stessa — cosicché un fold confermato raggiunge il filo dal livello sorgente, dispatch congelati compresi. Finché i dispatch recenti di una sessione registrano `none`, la vista è sola misurazione: il livello dell'acqua misura invece il conteggio riportato dal provider (lo scalino force e la consegna automatica continuano a funzionare). I fold si mettono in pausa solo quando anche il canale di superficie è inutilizzabile — una sonda di capacità durevole (sessione viva che espone `append`/`surface.nodes`, nessun lock di compattazione aperto), mai una finestra di recenza, così un riavvio non congela più il motore. Il banner di taglio contrassegna la riga con `wire=raw` solo quando nessun blocco di fold ha mai spedito una sostituzione di superficie, quindi una sessione con un blocco già spedito resta silenziosa anche dopo i riavvii. Gli host senza il meccanismo di superficie (o con il flag spento) mantengono esattamente quel comportamento legacy.

**Come i fold preservano gli hit di cache.** Ogni fold ripaga il prefisso una volta; l'obiettivo è il costo ammortizzato, non un tasso di hit perfetto. Il motore fa rispettare il contratto di cache: i fold sono solo in aggiunta — la frontier avanza soltanto e la zona congelata non viene più modificata; la view è ricostruita in modo deterministico da (cronologia, stato dei fold), quindi il prefisso serializzato resta identico al byte tra un fold e l'altro e la cache del fornitore continua a colpire; i confini di fold non separano mai una tool-call dell'assistant dal suo risultato; gli ultimi `trimProtectedTail` messaggi sono esenti; e tutto fallisce aperto — un errore interno degrada a pass-through, mai a una richiesta rotta.

**Arbitrato della compattazione (ritirato in 1.11.16).** L'arbitrato a livello di preset con `auto: false` silenziava la compattazione automatica di DSH perché il trim restasse l'unico trimmer semantico. Dal 1.11.16 il bundle non modifica alcun preset, quindi la compattazione automatica di DSH (linea di pressione tra i passi, retry da overflow, compattazione al cambio di modello) torna come rete di sicurezza di fabbrica dietro la scala di ripiegamento del trim, più precoce e deterministica; il livello di trim difende già le epoch di compattazione dell'host (ri-ancora la sua base dopo una compattazione e sospende il ripiegamento con un lucchetto di compattazione aperto). La `/compact` manuale continua a funzionare, e la consegna dello scalino force (che prende in prestito proprio quel percorso manuale) resta intatta.

**La scala (v1.11): piegatura a livelli T1/T2/T3.** Ogni piegatura di un intervallo grezzo produce un blocco T1. Quando i riassunti T1 si accumulano a loro volta (≥8000 token di massa di riassunto su ≥3 blocchi), il motore li distilla in UN SOLO blocco T2; i T2 si condensano allo stesso modo in un T3 — le sessioni di un mese smettono di derivare verso l'alto, perché il pavimento piegato non cresce più a ogni fold. I blocchi consumati si disattivano (mai eliminati), così la copertura resta esprimibile e il registro resta ispezionabile. La distillazione passa dallo stesso modello secondario, con una cadenza propria di 120 s e con porta di massa così da restare rara (ogni distillazione riscrive il filo dalla sua ancora in poi — le porte di massa tengono quel costo raro di proposito).

**Nulla trapela al modello.** Il motore non dice mai al modello di sessione un livello dell'acqua, una percentuale di riempimento, una dimensione di finestra o un numero di crescita — il giudizio resta ancorato al compito (a un modello a cui si dice «sei al 20%» si ancora «sembra sano» e rifiuta di piegare). Ciò che il modello PUÒ vedere, su richiesta, è `ctx_trim_status`: intervalli concreti comprimibili con le loro dimensioni reali. Tutta la misurazione vive in `decisions.log` e nel badge della pagina impostazioni — canali umani. Il richiamo di pressione in modalità advisory è l'eccezione voluta: in modalità `advisory` il modello guida il fold, quindi il motore gli comunica davvero la pressione e la linea di fold, sul canale esplicito di istruzioni.

**Eredità dei fork.** Una sessione forkata (fork di subagente) eredita lo stato dei fold del genitore per copia-al-fork — ma solo se lo stato del genitore esiste e la cronologia del figlio risolve davvero la frontier del genitore; altrimenti il figlio parte pulito. Un'eredità per figlio, idempotente tra riavvii.

**Il banner delle soglie legge la view.** Il banner delle soglie riporta il conteggio di token della view in uscita (ciò che il modello vede davvero dopo il ripiegamento) invece del totale memorizzato, così una sessione molto ripiegata non inchioda più il livello al — anzi — allo scalino hard.

## Come funziona

- La parte Host (`index.js` + `host/`) inietta le sezioni byte-stabili del system prompt (lingue / corsie / protocollo del livello dell'acqua / squadra) più la riga del livello dell'acqua in tempo reale tramite lo snapshot di runtime-context in coda (un canale che accoda invece di riscrivere la testa del prompt, quindi la cache di prompt del provider resta intatta), oltre al doppio cancello budget di lettura + enforce e i quattro comandi slash (il trio ctx più `/vision`). Ogni impostazione salvata vale già dall'assemblaggio del prompt successivo, senza riavvio. Nelle sessioni PTC (chiamate programmatiche agli strumenti) il guard PTC viene renderizzato come sezione finale e ribadisce che ogni strumento nominato va invocato dentro un programma `run_code` (`await tools.name(args)`), rendendo molto meno probabili i rifiuti `unknown tool` quando dottrine o cataloghi di skill nominano strumenti direttamente (una mitigazione a livello di prompt, non una garanzia rigida).
- La parte Client (`client.js`) renderizza la pagina delle impostazioni, il badge ⚡ e l'identificativo ◇ del modello nell'intestazione della sessione e l'avviso dinamico durante l'handover; gli snapshot di configurazione si leggono e scrivono tramite la famiglia di route Host.
- La voce «Switchman» (il nome si localizza secondo la lingua dell'interfaccia) nella barra laterale della home apre con un clic questa stessa pagina di configurazione come pannello centrale; la voce nelle impostazioni resta al suo posto.
- `cordis.patch.yml` è di sola inserzione dal 1.11.16: il bundle non modifica alcun preset di fabbrica — la dottrina self-first viene iniettata a runtime come sezione statica del system prompt (`switchman:doctrine`, ordine 10200, lo slot che occupava il persona suffix), così raggiunge ogni sessione, preset personalizzati inclusi, e un upgrade di DSH non può più rompere la creazione delle sessioni. Gli strumenti Agent Teams in sé vengono dal bundle di fabbrica e vengono abilitati automaticamente all'attivazione della modalità squadra.

## Manutenzione

- Dal 1.11.16 non c'è nulla da risincronizzare dopo un upgrade di DSH: il bundle non porta override di preset, quindi le modifiche ai preset di fabbrica non possono romperlo (la manutenzione precedente al 1.11.16 — risincronizzare le liste replicate dopo ogni cambio di preset — va in pensione con loro).
- Le righe di protocollo (tutti i tag `[SWITCHMAN:*]`: LANG, POOLS, POOLS-FEEDBACK, POOLS-DIFF, WATERMARK, TEAMS, CONSTRAINTS, SKILLS, TRIM, PTC, PTC-LEDGER, VISION, HANDOVER, HANDOVER-REFRESH) restano deliberatamente in inglese e stabili al byte — non localizzarle.
- `npm pack --dry-run` deve restare alla forma auditata (89 file / ~771 kB compressi, ~2,4 MB scompattati alla 1.16.0). `docs/` resta fuori dal pacchetto (non compare in `package.json files`), mentre tutti gli 11 file README (l'inglese più le 10 traduzioni `README.*`) vengono sempre spediti da npm.
- **Zero dipendenze a runtime — un invariante rigido.** I pacchetti del piano host (`@deepseek-ai/schemastery`, cordis, …) sono dichiarati solo come `peerDependencies`, e il DSH in esecuzione li soddisfa dalla propria copia. Una normale voce `dependencies` viene installata fisicamente nello spazio di lavoro del profilo (`<profile>/node_modules/…`), dove mette in ombra la copia dell'host per ogni altro plugin residente nel profilo — è esattamente ciò che ha mandato in crash il mercato plugin di dshmarket quando 1.7.0 portava schemastery come dipendenza (due istanze di schemastery in un processo; gli schemi del mercato non corrispondevano più a quelli dell'host). `scripts/validate.mjs` fallisce se una voce `dependencies` riappare, così installare, aggiornare o rimuovere dsh-switchman non può mai toccare ciò che dshmarket o qualsiasi altro bundle della comunità risolve a runtime.

## Ringraziamenti

Il design di piegatura a livelli (T1/T2/T3) è stato ispirato da [billion-context](https://github.com/ranxianglei/billion-context) — grazie per aver reso open source l'idea.

## Download

Tutti i download npm dalla prima pubblicazione, cumulativi — tracciati dall'[API ufficiale dei download npm](https://api.npmjs.org/) e aggiornati ogni giorno da GitHub Actions ([script del grafico](scripts/downloads-chart.mjs)):

![Download npm cumulati per dsh-switchman](docs/assets/downloads.svg)

## License

MIT
