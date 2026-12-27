# dsh-switchman

[English](./README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | **Deutsch** | [Italiano](./README.it.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

## Sitzungsanweisungen

Unter Einstellungen → dsh-switchman → **Anweisungen** legen die Markdown-Editoren Text vor und nach dem System-Prompt fest. Neue Sitzungen frieren diese Werte ein; spätere Änderungen wirken sich nicht auf bestehende Sitzungen aus. Bei normalen Presets stehen beide Texte in der Systemebene; der Nachtext steht beim ersten Zusammenbau und Wiederaufbau zuletzt, später können jedoch Systemabschnitte folgen. Presets mit vollständigem Prompt verwenden stattdessen das separate Feld vor der ersten Nutzernachricht; auch die standardmäßige switchman-Doktrin liegt dort auf der Nutzerebene und hat geringere Priorität als das System. Switchmans Faltung schützt diese Nachricht, die native DSH-Komprimierung kann sie aber umschreiben oder entfernen. Anweisungen verbrauchen Kontext; ein nicht verfügbarer oder beschädigter Snapshot-Speicher kann den Start oder die Fortsetzung einer Sitzung verhindern.

> **Die Switchman-Familie**, gleicher Autor, gleiche Dispositions-Philosophie: [opencode-switchman](https://github.com/mrzturn/opencode-switchman) (das OpenCode-Original) · [zcode-switchman](https://github.com/mrzturn/zcode-switchman) (die ZCode-Portierung) · **dsh-switchman** (dieses Repo, die DeepSeek-Harness-Edition).

![dsh-switchman — der Kontext-Wasserstand stellt die Weichen und wirft jede Aufgabe in die richtige Spur](docs/assets/hero.svg)

> Dem Kontext einen Wasserzähler geben; jede Aufgabe findet ihre Spur von selbst.

## Warum dsh-switchman?

Wer lange mit DSH arbeitet, ärgert sich über zwei Dinge. Erstens werden Sessions mit der Zeit schwer: Die Historie bläht den Kontext auf Hunderttausende Token, das Modell vergisst, wird langsam und teuer, und ein manuelles /compact verliert Details. Zweitens delegiert ein Agent, wenn er es denn tut, aus den falschen Gründen — die Aufgabe ist groß, oder Parallelität liegt zum Greifen bereit —, und ein frischer Subagent leitet alles, was die Session schon wusste, neu her, was mehr kostet, als es bringt.

dsh-switchman ist ein Plugin für [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). Nach der Installation bleibt das Hauptmodell selbst am Werk — nur eben klüger: es wählt seine Gefechte aus, delegiert Kleinkram in billige Spuren und lässt dringende oder schwere Arbeit per Intent-Routing beim passenden Modell landen, und wo es wirklich darauf ankommt, greift es selbst an; es schält Ballast ab und destilliert das Wesentliche — verdauten Gesprächsverlauf faltet es zu kompakten Zusammenfassungen, der Wasserstand überwacht jeden Ausgabenposten, und der Kontext bleibt leicht unterwegs; und wenn Delegieren wirklich angebracht ist — Kontext-Hygiene, eine zweite Perspektive oder dein ausdrücklicher Wunsch —, kann es stehende Teamkollegen an Bord holen, die sich auf einem gemeinsamen Task-Board mit anpacken, während es sich auf Disposition und Abnahme zurückzieht; ein Team bildet es nie allein, weil viel zu tun ist. Es ist kein neues Modell, sondern ein Dispositionsregelwerk an DSH plus eine Einstellungsseite — und es tut zehn Dinge:

**1. Automatisches Kontext-Trimming: die Session wird länger, die Kosten bleiben flach.** Ein manuelles `/compact` wartet auf dich, verliert Details und durchschlägt den Prompt-Cache des Anbieters. Die Trim-Engine automatisiert das alles: verdaute Abschnitte der Unterhaltung werden an Leerlauf-Grenzen zu kompakten deterministischen Zusammenfassungen gefaltet (ein Side-Model schreibt sie; unter Notfalldruck wird mechanisch ohne Modellaufruf gefaltet), und jeder ausgehende Request wird fortan aus dem Fold-State neu gebaut — Zusammenfassungsblöcke vertreten die gefalteten Bereiche, der lebende Schwanz bleibt wortwörtlich stehen. Das gespeicherte Sitzungslog wird nie umgeschrieben, und der laufende Stream wird nie angetastet. Folds hängen nur an und der Neuaufbau ist deterministisch, daher bleibt der serialisierte Präfix zwischen Folds byteidentisch und der Anbieter-Cache trifft weiter; jeder interne Fehler fällt im Fail-Open zur transparenten Durchreichung zurück — nie ein kaputter Request. Vier vollautomatische Stufen (Wachstumsschranke / Budgetlinie / Druck / Notfall), plus ein Advisory-Modus, in dem das Modell selbst faltet — die Mechanik steht unten im Abschnitt „Automatisches Kontext-Trimming“.

**2. Kontext-Wasserstand: lange Sessions platzen nicht.** Jede Runde zählt die Session-Tokens in Echtzeit; drei Stufen schrauben sich hoch: 80k (soft, einstellbar) verlangt schmalere Lesevorgänge — delegiert werden darf nur die massenhafte Aufnahme von geringem Wert, niemals weil der Druck hoch ist; 100k (hard) strafft das Einzellese-Budget und lenkt auf den Abschluss; 200k (force) übergibt automatisch — das Übergabedokument wird geschrieben (das append-only Sitzungslog ist dabei die vollständige Sicherung), der Kontext komprimiert, die Session geweckt und läuft weiter, ohne dass die Aufgabe abreißt. Auch Hintergrund-Subagents, die im Moment der Übergabe noch laufen, gehen nicht verloren: id, Aufgabe und Report-Pfad landen im Übergabedokument; die fortgesetzte Session weiß, wo sie Reports abholt, und vergibt nichts doppelt; jeder Subagent trägt zusätzlich eine eigene harte Obergrenze und verlässt nach seinem HANDOFF-Summary die Bühne. Der Wasserstand liest den View nach dem Trimming — das, was das Modell wirklich sieht —, deshalb bleibt eine stark gefaltete Session nicht mehr auf den hohen Stufen hängen. Ohne Folding-Engine (Trimming aus oder nur Messung) wird die Leiter nicht unverändert angewendet, sondern aus denselben drei Werten abgeleitet — force behält 90%, hard ist der kleinere Wert aus dem Hard-Wert und der Hälfte der abgeleiteten Force-Stufe, soft ist der frühere von Soft-Wert und Sitzungsstart + 20k (`wmNoFoldTiers` = `derive`; `inherit` übernimmt die Werte unverändert) — und die Soft- und Hard-Linien geben eine enge Dispatch-Erlaubnis frei: eine in sich geschlossene Teamaufgabe, die mehrere Werkzeugschritte braucht, oder eine Leseoperation mit großen Rohausgaben darf jetzt delegiert werden, während Lesevorgänge auf dem kritischen Weg, Entscheidungen und Verifikation in der eigenen Hand bleiben. Mit Folding tragen diese Linien keinen Dispatch-Text über diese enge Klausel hinaus. Passt dir die Automatik nicht: `/ctx-pause` stoppt alle Aktionen (die Messung läuft weiter), `/ctx-resume` holt alles jederzeit zurück — nach einem Neustart kommt es auch von selbst wieder; `/ctx-handover` startet dieselbe Übergabe auf Zuruf, ohne auf die Obergrenze zu warten. Ein Subagent, der an seinem Wasserstand zurückkommt, übergibt die Aufgabe — das ist nie das Ende der Arbeit: Der Kontext des Elternteils trägt eine Laufzeitzeile, die den Subagenten beim Namen nennt, was er erarbeitet hat und was offen bleibt, samt dem exakten Tag für den nächsten Dispatch, und die Doctrine macht die Fortsetzung zur Pflicht. Die Fortsetzung ist standardmäßig ein ganz neuer Subagent (derselbe nur, solange Folding an ist und sein Kontext auf oder unter seiner Soft-Linie liegt); drei Fortsetzungen in Folge ohne schrumpfenden Rest stoppen die Zeile und fragen den Nutzer. Mit Folding bleiben die Soft- und Hard-Linien der Subagents stumm — die Folding-Engine verwaltet den Kontext — und jedes Leseergebnis ist für sich gedeckelt (`wmFoldReadCapTokens`, 20000 Token): ein überdimensionales `read` / `glob` / `grep` wird auf die Grenze gekürzt, mit einem Hinweis auf das nächste `offset` / `limit`; das Lesen geht in derselben Runde weiter, nichts wird abgelehnt, `bash` zählt mit, wird aber nie gekürzt.

**3. Intent-Routing: die Nachricht kommt, das Modell rückt an seinen Platz.** „Auto (Intent-Routing)“ für die Session gewählt, stuft ein kleines Klassifikator-Modell jede Nutzernachricht ein und lässt sie beim am besten passenden Kandidaten landen — jeder Kandidat trägt eine einzeilige Fähigkeitsnotiz als Entscheidungshilfe. Der Entscheid gilt für die jeweilige Runde: Bei zu geringem Vertrauen oder noch offenem Cache-Fenster bleibt das aktuelle Modell in Verwendung (sein Prompt-Cache zahlt weiter); gewechselt wird erst, wenn das Vertrauen hoch genug ist oder das aktuelle Modell nicht unter den Kandidaten steht. Der Wechsel geschieht still auf der Aufrufebene — keine „Modell gewechselt“-Geräusche in der Session —, während ein Chip über dem Eingabefeld die aktuelle Route und das Vertrauen live zeigt. Entscheidungsmodelle wie allgemeine Chatmodelle taugen gleichermaßen als Klassifikator; Kandidaten, Schwellen und Cache-Fenster sind immer nur eine Einstellungsseite entfernt.

**4. Agent Teams: vom Einzelkämpfer zum Team.** Standardmäßig an — die Team-Doctrine ist direkt nach der Installation aktiv; willst du solo bleiben, schaltest du sie einfach aus. Zwei unabhängige Schalter auf der Einstellungsseite: **Agent-Teams** injiziert die Team-Doctrine (Self-first-Orchestrierung: Arbeit bleibt standardmäßig in dieser Sitzung, Delegieren nur für Kontext-Hygiene oder eine zweite Perspektive + gestufte Verifikation + Task-Board-Disziplin) und aktiviert DSHs Agent Teams automatisch — das Hauptmodell kann stehende Teamkollegen an Bord holen (`spawn_teammate`), Aufgaben aufs gemeinsame Task-Board legen (`team_task_*`) und Teamkollegen anschreiben. Wann ein Team gebildet wird, folgt klarer Disziplin: Jede Runde wird an drei strukturellen Constraint-Tags gemessen — parallelisierbare Teilaufgaben, Berechtigungsgrenzen, Fähigkeitslücken; treffen mindestens zwei zu, ist die strukturelle Voraussetzung für ein stehendes Team erfüllt — ob überhaupt delegiert wird, entscheidet weiterhin die Self-first-Regel, und wenn delegiert wird, ist das Team der bevorzugte Kanal; sonst bleibt der einzelne Subagent-Dispatch der Standardweg, sobald eine Delegation gerechtfertigt ist, und Teams entstehen nur auf ausdrücklichen Wunsch; Aufgabengröße, Leseumfang und Kontextdruck sind nie Gründe zum Delegieren. Ausgeschaltet verschwinden die Team-Klauseln spurlos, und Tools werden laufenden Sessions nie entzogen. **Subagent-Modell-Whitelist-Sync** schreibt die Union aller sechs Pools komplett in die Autorisierungs-Whitelist von DSH — switchman ist die alleinige Wahrheitsquelle, keine Doppelkonfiguration (wirksam als Snapshot je neuer Session).

**5. Sechs Dispatch-Pools: das richtige Modell für jede Arbeit.** Der Pool wird zuerst nach Aufgabenkategorie gewählt — was in einem Pool steckt, entscheidet nie, welcher Pool gewählt wird: Economy (fehlertolerante Massenausgabe, wo billig genügt), Mechanical (regelgebundene Arbeit mit einer Korrektheitsschwelle — Codemods, Migrationen, Scaffoldings, Testgenerierung, skriptgestützte Nachschlagearbeiten), Main (urteilsbedürftige, in sich geschlossene Teilaufgaben), Hard (eine zweite Meinung zu einer Entscheidung, die Sie schon getroffen haben, von einem anderen Modell — nie „das ist schwer, geben Sie es ab“), Vision (nur wenn das Modell der Session die Eingabe nicht lesen kann), Review (Kritik an einem Artefakt: unabhängige Prüfung oder adversarielle Prüfung). Die Kategorien gelten nur für einen Dispatch, den die Self-first-Regel bereits rechtfertigt — sie liefern also keinen zusätzlichen Grund zu delegieren. Auf der Einstellungsseite kreuzt man Kandidaten an, ordnet Prioritäten, vergibt Noten S/A/B/C und nagelt je Route einen Reasoning-Aufwand fest — das Aufwand-Dropdown führt die Stufen, die das Modell tatsächlich beherrscht, nicht generische drei. Im Prompt jeder Runde steckt der `[SWITCHMAN:POOLS]`-Block — die Pool-Kategorien plus Ihre Rangfolge-Tabelle —, und das Hauptmodell wählt zuerst den Pool und nimmt dann die Einträge dieses Pools in ihrer gelisteten Reihenfolge. Drei Enforcement-Modi: aus / Empfehlung / enforce (enforce = Modelle außerhalb der Pools werden glatt abgelehnt).

**6. Sprachpräferenzen: einmal fragen, für immer merken.** Je ein Dropdown für Antworten, Code-Kommentare und Dokumente; Geltungsbereich global oder je Projekt (`.switchman/lang.json`). Leer lassen geht auch — beim ersten Einsatz wird einmal in der Sprache deiner DSH-Oberfläche gefragt, danach hält sich jede Session daran.

**7. Oberflächensprache: das Plugin selbst spricht mit.** Oben auf der Einstellungsseite, im Bereich „Oberfläche“, sitzt das Dropdown „Oberflächensprache“ (Setting-Schlüssel `uiLocale`): Auto (folgt der Sprache der DeepSeek-Harness-App; Werkseinstellung: Vereinfachtes Chinesisch) oder jede eingebaute Oberflächensprache nach Wahl — die Optionen erscheinen stets als Eigenname der Sprache, unübersetzt. Umgeschaltet wird nur die Oberfläche des Plugins selbst (Abzeichen, Home-Panel, Einstellungsseite), nie die Sprache der DSH-App: die Auswahl ist sofortige Live-Vorschau ohne Neustart, wird nach dem Speichern gemerkt und beim nächsten Start wiederhergestellt, und jeder Fehler fällt auf die App-Sprache zurück; die Wörterbücher liegen vollständig im Plugin-Bundle, kein Download.

**8. Gestufte Verifikation: jede Änderung wird geprüft.** Jede Änderung wird in der Session verifiziert, die sie geschrieben hat; eine, die Kern- / Sicherheits- / Datenkonsistenz-Logik berührt oder Code erreicht, den diese Session nicht gelesen hat, geht an einen Tester, und eine über 300 Zeilen oder mit Berührung dieser Logik zusätzlich an einen unabhängigen Reviewer. Das Review-Modell wird am Modell des „Agents, der den Diff geschrieben hat“ verankert und möglichst vermieden; wenn der Pool es nicht hergibt, wird im Ergebnis DOWNGRADED deklariert. Ein „nutz kein Team“ genügt — sofort wieder Einzeltäter.

**9. `/vision`: reine Textmodelle kriegen trotzdem Bilder.** Kann das Hauptmodell keine Bilder lesen, lehnt DSH Bildnachrichten an der Tür ab. Bild einfügen, `/vision was ist an diesem Bild falsch` eintippen — das Bild geht an ein Modell aus dem Vision-Pool, das Urteil kommt in die laufende Session zurück. Über dem Eingabefeld steht vorab „das aktuelle Modell kann keine Bilder lesen“; wird der direkte Bildversand abgelehnt, wird die Nachricht automatisch als `/vision` umgeschrieben und erneut gesendet — kein manueller zweiter Versuch. Ohne konfigurierten Vision-Pool verweigert der Befehl und weist auf die Einstellungen.

**10. Korrektur-Feedback für gescheiterte Edits: Der fehlgeschlagene Edit erklärt sich selbst.** Schlägt eine literale Ersetzung (`edit` / `str_replace_editor`) mit „old_str nicht gefunden“ oder „mehrere Treffer“ fehl, diagnostiziert das Plugin die Datei an Ort und Stelle (nur lesend, schreibt niemals), fängt den nativen Fehler ab und liefert stattdessen selbstkorrigierendes Feedback: fehlt der old_str wirklich (die Datei hat sich seit dem Lesen geändert) oder hat ihn nachgestellter Leerraum / Einzugs-Drift getäuscht (mit exaktem Korrektur-Anker); bei Mehrfachtreffern wird jede Fundstelle mit Zeilennummer und begrenzten Auszügen zitiert; für das `edit`-Werkzeug gibt es zusätzlich den `replace_all`-Hinweis; nach dem dritten gleichartigen Fehlschlag an derselben Datei kommt eine Zeile „Strategie wechseln“. Standardmäßig an (`editFeedbackEnabled`); die Diagnose ist Best-Effort — jeder interne Fehler lässt den nativen Fehler unangetastet durch.

Auch mit nur einem Modell lohnt sich die Installation — automatisches Trimming, Wasserstandskontrolle und gestufte Verifikation hängen nicht von der Modellzahl ab; lange Single-Model-Sessions profitieren genauso. Intent-Routing entfaltet seine Wirkung erst mit mehreren Modellkandidaten — lass es aus, bis du die Truppe erweiterst.

## Mitgelieferte Skills

- **db-query** — Nur-Lese-Prüfung für MySQL / Redis: SQL-Abgleiche fahren, Cache-Keys / TTL nachschlagen, Konsistenz über Datenbanken hinweg prüfen; jede Schreiboperation wird abgelehnt. Vor der ersten Nutzung einmalig initialisieren (siehe unten).
- **git-commit-message** — erzeugt regelkonforme Commit-Texte; nur Text, nie git.
- **requirement-docs** — der einheitliche Standard für Anforderungsanalyse / PRD / Design-Dokumente; Ergebnisse werden nach `docs/requirements-and-design/` archiviert.
- **sharp-review** — adversative Bewertung einer Idee, eines Plans, Designs oder einer Entscheidung: Prämissen klären, echte Schwächen (höchstens 5, nie aufgefüllt) mit Beleg und billigster Korrektur, alternative Pfade, Pre-Mortem, Urteil „weiter / eine Sache ändern / stopp“. Wird nur auf ausdrücklichen Wunsch geladen; nicht für Code-Diffs.
- **advisory-modes** — fünf nachfragegesteuerte Denkvorlagen mit fester Ausgabestruktur: erst klären, vom Ziel rückwärts planen, Expertenblick, Entscheidungstabelle, Material ausbeuten. Wird nur geladen, wenn eine davon benannt wird; nie Standardverhalten.

## Schnellstart

**Voraussetzung**: DSH 0.3.0-rc.4 oder neuer (`engines.dsh` = `>=0.3.0-rc.4`; Vorabversionen zählen). Auf einer älteren Laufzeitumgebung meldet die Plugin-Verwaltung den Bereich als nicht erfüllte Anforderung und blockiert Installation und Aktivierung — die neueste Version, die sich dort installieren lässt, ist 1.11.17.

1. **Installieren** — in einer beliebigen Session den Agent ranlassen oder über die Plugin-Verwaltung der Web-Oberfläche:

   ```
   plugin_manager: install_bundle  target=dsh-switchman
   ```

   Oder aus einem lokalen Checkout installieren (link-Modus; nach einem Update per `remove_bundle` + `install_bundle` neu installieren):

   ```
   plugin_manager: install_bundle  target=/path/to/dsh-switchman
   ```

   Oder im Terminal mit dem `dsh`-Befehl — das Profil passend zur Betriebsart wählen:

   ```bash
   dsh plugin --profile web add dsh-switchman      # Web GUI
   dsh plugin --profile desktop add dsh-switchman   # Desktop-App
   ```

2. **DSH neu starten** — die App vollständig beenden und wieder öffnen (ein Seiten-Reload zählt nicht); erst dann erkennt die Client-Modultabelle das Bundle.

3. **Konfigurieren** — Einstellungen → dsh-switchman oder „Switchman“ in der Startseiten-Seitenleiste. Die Konfiguration ist eine einzige Seite und sieht so aus — einmal von oben nach unten durchgehen, fertig:

   Jeder Tab ist eingeklappt; der Tab, den es einzurichten gilt, zeigt beim Aufklappen Screenshot und Hinweise.

   <details>
   <summary>Allgemein</summary>

   ![Einstellungsseite von dsh-switchman, Tab „Allgemein“](docs/assets/tabs/general-de.png)

   - **Oberfläche** — die Oberflächensprache des Plugins selbst. Im Screenshot steht das Dropdown auf „Deutsch“ — eine Live-Vorschau des Umschaltens; der Auslieferungs-Standard ist Vereinfachtes Chinesisch (`uiLocale` = `zh`); Auto folgt der App-Sprache von DSH. Eine gewählte Sprache schaltet die Seite sofort um und wird nach dem Speichern gemerkt; jederzeit zurück auf Auto.
   - **Sprachen** — die Sprachen der Agent-Ergebnisse. Der Geltungsbereich steht im Screenshot auf „Global (dieses Profil)“ (je Projekt ebenfalls möglich, jedes liest `.switchman/lang.json`); die drei Dropdowns Antwort / Code-Kommentare / Dokumente stehen im Screenshot alle auf Deutsch, jedes angezeigt als „Eigenname (Tag)“ — z. B. „Deutsch (de)“ — mit einer Statuszeile „aktuell: …“ darunter. Alle drei leer lassen geht auch — beim ersten Einsatz wird einmal gefragt, danach gemerkt.

   </details>

   <details>
   <summary>Anweisungen</summary>

   ![Einstellungsseite von dsh-switchman, Tab „Anweisungen“](docs/assets/tabs/instructions-de.png)

   - **Anweisungen** — drei Markdown-Felder: Text vor dem System-Prompt, danach und vor der ersten Nutzernachricht (das Feld auf Nutzerebene, das die Complete-Prompt-Presets verwenden). Neue Sessions frieren den aktuellen Text ein; das Folding von Switchman schützt ihn, die native Kompaktierung von DSH kann ihn dennoch umschreiben.

   </details>

   <details>
   <summary>Dispatch</summary>

   ![Einstellungsseite von dsh-switchman, Tab „Dispatch“](docs/assets/tabs/dispatch-de.png)

   - **Dispatch-Pools** — sechs Karten in einer Spalte: Economy / Mechanical / Main / Hard / Vision / Review. Kandidaten je Provider ankreuzen; ein Haken bei „manuelle Reihenfolge“ macht daraus eine nummerierte Prioritätsliste, sortiert mit ↑ ↓ ✕; je Route lässt sich der Reasoning-Aufwand festnageln (Standard „wie Spur“). Die Zusammenfassungszeile oben aktualisiert live — im Screenshot: „4/6 Pools gesetzt · 14 im Ranking · Modus Empfehlung“.
   - **Fähigkeits-Ranking + Enforcement-Modus** — die Vereinigung der gewählten Modelle über alle sechs Pools, nach Fähigkeit sortiert, das stärkste zuerst (im Screenshot glm-5.3 auf S und glm-5.3-flash auf A verankert), umsortier- und kürzbar; Enforcement-Modus Empfehlung / enforce (enforce = Modelle außerhalb der Pools werden glatt abgelehnt).

   </details>

   <details>
   <summary>Intent</summary>

   ![Einstellungsseite von dsh-switchman, Tab „Intent“](docs/assets/tabs/intent-de.png)

   - **Intent-Routing** — der Hauptschalter, die Small-Model-Route des Klassifikators, der Klassifikatortyp (chat / systemone), die eigene Kandidatenliste (je Eintrag eine Zeile Fähigkeitsbeschreibung), Cache-Fenster / Vertrauensschwelle / Klassifikations-Timeout / Verlaufsbudget und ein optionales Fallback-Modell. Eingeschaltet erscheint in der Modellauswahl der lokalisierte Eintrag „Automatisch (Intent-Routing)“, und der Status-Chip über dem Eingabefeld zeigt Routing-Modell und Vertrauen.

   </details>

   <details>
   <summary>Constraints</summary>

   ![Einstellungsseite von dsh-switchman, Tab „Constraints“](docs/assets/tabs/constraints-de.png)

   - **Constraints** — die P0-Beratungsschicht: die `[SWITCHMAN:CONSTRAINTS]`-Tagzeile mit der Tabelle annotierter Skills, das Skill-Registry-Verzeichnis (Standard `<cwd>/.dsh-switchman/skills/`), die Blöcke `[SWITCHMAN:POOLS-FEEDBACK]` und `[SWITCHMAN:POOLS-DIFF]`, die Sichtbarkeit von Dispatch-Ergebnissen und korrigierendes Feedback bei Editierfehlern. Rein beratend: das Dispatch-Verhalten bleibt unverändert.

   </details>

   <details>
   <summary>Wasserstand</summary>

   ![Einstellungsseite von dsh-switchman, Tab „Wasserstand“](docs/assets/tabs/watermark-de.png)

   - **Kontext-Wasserstand** — die drei Schwellen (im Screenshot 80000 / 100000 / 200000), das Einzellese-Budget (3500), das Verhalten der Hard-Stufe (drosselnd durchlassen / blockieren), der Schalter für die Auto-Übergabe, die eigenen Obergrenzen der Subagents und die Auswahl „Stufen ohne Folding“ (`wmNoFoldTiers`: aus den Werten oben ableiten — die Voreinstellung — oder sie unverändert übernehmen) — alles in diesem Bereich. Unten die Befehlszeile: `/ctx-pause` Eingriffe pausieren · `/ctx-resume` fortsetzen · `/ctx-handover` Übergabedokument schreiben und sofort übergeben (die Session wird erst an eine Leerlauf-Grenze geführt und dann komprimiert — das Ergebnis kann ein paar Minuten dauern). Mit Folding begrenzt die **Lese-Deckelung im Folding-Modus** (`wmFoldReadCapTokens`, 20000), was ein einzelnes `read` / `glob` / `grep`-Ergebnis zurückgeben darf — ein überdimensionales Ergebnis wird mit einem Hinweis gekürzt, die weiteren Lesevorgänge der Runde laufen weiter (`bash` wird mitgezählt, aber nie gekürzt).

   </details>

   <details>
   <summary>Trim</summary>

   ![Einstellungsseite von dsh-switchman, Tab „Trim“](docs/assets/tabs/trim-de.png)

   - **Kontext-Trim** — Trim-Modus und Auto-Trim-Schalter, Leiter-Folding (T1 / T2 / T3), Komprimieren nach Budget, die geschützte Aufgabenabsicht, die Schwellen für Wachstum / Zuwachs / Druck / Notfall, Zusammenfassungs- und Fallback-Fold-Modell sowie das Debug-Log.

   </details>

   <details>
   <summary>Agent-Teams</summary>

   ![Einstellungsseite von dsh-switchman, Tab „Agent-Teams“](docs/assets/tabs/teams-de.png)

   - **Agent-Teams** — die zwei Schalter für Team-Modus und Whitelist-Sync, beide standardmäßig an; im Screenshot an, mit Sync-Statuszeile unter dem Schalter.

   </details>

   <details>
   <summary>MCP</summary>

   ![Einstellungsseite von dsh-switchman, Tab „MCP“](docs/assets/tabs/mcp-de.png)

   - **MCP** — der MCP-Manager von DSH: jeder für dieses Profil verfügbare Server mit Aktionen zum Testen, Neustarten, Bearbeiten und Entfernen, dazu ein Formular zum Hinzufügen. Änderungen auf diesem Tab werden sofort gespeichert und wirken sofort.

   </details>

   <details>
   <summary>Skills</summary>

   ![Einstellungsseite von dsh-switchman, Tab „Skills“](docs/assets/tabs/skills-de.png)

   - **Skills** — die Skills, die DSH aus den nativen Skill-Verzeichnissen (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`) liest; die eingebauten (`advisory-modes`, `sharp-review`) sind markiert. Skills lassen sich direkt aktivieren, bearbeiten, löschen oder neu anlegen.

   </details>
    <details>
    <summary>Speicher</summary>

    ![Die dsh-switchman-Einstellungsseite, Tab Speicher](docs/assets/tabs/memory-de.png)

    - **Speicher** — die drei Schalter oben (aktivieren, Agent schreibt, Index-Obergrenze) werden mit der Seite gespeichert; die Speicherverwaltung darunter listet die Einträge eines Projekts in drei Ansichten (Abgelegt, Noch abzulegen, Papierkorb) mit Anheften / Bearbeiten / Vergessen, Markieren und Stapelverarbeitung, einem Anlegeformular hinter **Neuer Eintrag** neben den Ansichten (es klappt nach dem Speichern wieder zu; ein dort angelegter Eintrag ist sofort abgelegt), und speichert für sich allein. Die Projektauswahl zeigt je Ebene die Zahl der **abzulegenden** Einträge und weist daneben auffällig auf wartende Erinnerungen hin; der danebenstehende Wähler **Sprache der Erinnerungen** legt fest, in welcher Sprache neue Einträge geschrieben werden (global vorgegeben, pro Projekt übersteuerbar); solange die Seite ungespeicherte Änderungen hat, zeigt der **Switchman**-Eintrag der Seitenleiste einen roten Punkt.

     </details>

     <details>
     <summary>Projektordner</summary>

     ![Die dsh-switchman-Einstellungsseite, Tab Projektordner](docs/assets/tabs/projects-de.png)

     - **Projektordner** — der Schalter oben wird mit der Seite gespeichert. Die Verwaltung darunter listet für jeden Workspace das Hauptverzeichnis, zugehörige Ordner und deren jeweilige Zugriffsstufe (Schreibgeschützt / Bearbeitbar); über „Ordner hinzufügen“ (nativer Verzeichnisauswahldialog), das Stufenmenü und „Entfernen“ lassen sich Ordner verwalten. Änderungen werden sofort gespeichert.

     </details>

 4. **Prüfen** — in der Session-Kopfzeile erscheint das ⚡-Abzeichen „autonome Delegation“ (daneben ◇ mit dem Modell der Session); oder das Modell einfach fragen: „Wie lautet die Überschrift des letzten Abschnitts deines System-Prompts?“ — die Antwort sollte das dsh-switchman-Regelwerk nennen.

**Einmalige Initialisierung von db-query** (Skript-Abhängigkeiten landen im Skill-Verzeichnis und verschmutzen das Projekt nicht):

```bash
bash <Installationsverzeichnis>/skills/db-query/scripts/setup.sh
```

**Empfehlung zur Klassifikator-Wahl:** Wer das Entscheidungsmodell lokal betreiben will, fährt am besten `d3:4b-mxfp8` mit Ollama — als Klassifikatortyp „Entscheidungs-Endpunkt (systemone)“ wählen, als Endpunkt `http://127.0.0.1:11434/v1/systemone` und als Modellnamen `d3:4b-mxfp8` eintragen. Für den Chat-Klassifikator aus dem LLM-Katalog empfiehlt sich ein kleines Cloud-Modell oder ein kleines lokales Modell ohne Thinking- (Reasoning-)Fähigkeit — abgeschaltetes Thinking senkt Latenz und die Timeout-Fehlerrate der Klassifikation zugleich.

## Standardkonfiguration

Alles Folgende sind die vollständigen Werte direkt nach der Neuinstallation (maßgebliche Quelle: das zod-Schema in `host/config.js`).

**Oberfläche und Sprachen**: `uiLocale` = `zh` (Vereinfachtes Chinesisch; `auto` folgt der Sprache der DSH-App); `langScope` = `project`; `langConversation` = `zh-CN`; `langComments/Docs` = leer (Werkseinstellung; wenn geleert, in der ersten Session einmal gefragt, dann gemerkt; die Sprache von Kommentaren und Dokumenten folgt der Konversationssprache).

**Dispatch-Pools**: alle sechs Spuren (economy/mechanical/main/hard/vision/review) starten ohne Kandidaten (= die Standardmodelle des Systems, keine Einwirkung); manuelle Reihenfolge und gepinnter Aufwand sind aus/leer; `dispatchEnforce` = `advice` (nur Empfehlung, nichts wird erzwungen).

**Kontext-Wasserstand**: soft `80000` / hard `100000` / force `200000` Token; Einzellese-Budget `3500`; Verhalten bei Budgetüberschreitung `cap` (kürzen mit Warnung); `wmAutoHandover` = an (bei force Übergabedokument schreiben + Komprimierung, automatisch); die harte Obergrenze für Subagents = an (gemeinsame 200k); ohne Folding-Engine werden die drei Stufen aus diesen Werten abgeleitet — force × 0.9, hard = min(hard, die Hälfte der abgeleiteten Force-Stufe), soft = min(soft, Sitzungsstart + 20k) — sie rücken nur nach vorn, nie nach hinten (`wmNoFoldTiers` = `derive`; `inherit` übernimmt die Werte unverändert). Mit Folding bleiben die Soft-/Hard-Linien der Subagents stumm, und der Lese-Deckel pro Ergebnis `wmFoldReadCapTokens` = `20000` Token gilt für `read` / `glob` / `grep` (ein überdimensionales Ergebnis wird mit einem Hinweis auf das nächste `offset` / `limit` gekürzt; später in der Runde wird nichts abgelehnt; `bash` mitgezählt, nie gekürzt). Übergabe-Fortsetzung: ein `partial` HANDOFF eines Subagents öffnet im Elternteil eine Laufzeiterinnerung, bis ein Fortsetzungs-Subagent wirklich startet (ein von DSH abgelehnter Dispatch lässt sie bestehen) oder eine Nutzerrunde beginnt; drei Fortsetzungen in Folge ohne sichtbar schrumpfenden Rest — eine nicht aufgeschlüsselte Liste zeigt das nie → STOP und den Nutzer fragen, und eine Nutzerrunde setzt den Zähler zurück.

**Agent Teams**: `teamsMode` = an; `syncWhitelist` = an (die beiden Schalter sind unabhängig voneinander).

**Korrektur-Feedback für Edit-Fehler**: `editFeedbackEnabled` = an (schreibt native Fehler der Edit-Werkzeuge mit rein lesender Diagnose um; aus gehen native Fehler unverändert durch).

**Intent-Routing** (ab Werk unbrauchbar; nötig sind Klassifikator + mindestens ein Kandidat + der Hauptschalter): `intentEnabled` = aus (ist er aus, bleibt der Auto-Eintrag verborgen, und Sessions, die bereits Auto gewählt hatten, laufen über die Fallback-Kette); Klassifikator-Route nicht gesetzt; Klassifikatortyp `chat`; Kandidatenliste leer (die mitgelieferten Kategorien nehmen erst mit eingetragenem Modell am Routing teil); Cache-Fenster `300` s / Umschalt-Vertrauensschwelle `80` / Klassifikations-Timeout `60000` ms; Verlauf `6` Nachrichten / `1200` Zeichen; optionale `intentFallbackRoute` nicht gesetzt, mit eigenem Effort nach Modell-Standard, sobald später konfiguriert; `intentContextWindow` = `250000`.

**Kontext-Trimming**: `trimEnabled` = an; `trimMode` = `auto` (Hinweise + Fold-Werkzeuge + automatische Folds an der Leerlauf-Grenze: Wachstumsschwelle / Budgetlinie / Druck / Notfall); Wachstumsschwelle `22500` + Zuwachs `55000` Tokens; Budgetlinie an (Kompressionsziel = aktuell × `0.5`, begrenzt durch das Pool-Budget); Druck `45%` / Notfall `90%`; Advisory-Hinweis `50%` / `80%`; geschütztes Ende `6` Nachrichten; Fold-Takt-Obergrenze `30` pro Stunde; Nebenmodell nicht gesetzt (folgt Anbieter/Modell der Session, nicht dem Effort des Session-Aufrufs); ohne expliziten Effort-Pin gilt die niedrigste aktivierte Reasoning-Stufe aus den Modell-Metadaten, bei reinen Toggle-Modellen `off`, und ohne Reasoning-Unterstützung oder ohne Metadaten wird der Effort weggelassen (Modell-Standard). Die Ladder-Destillation teilt diese Route und Politik; eine konfigurierte Fold-Fallback-Route hat einen eigenen Effort-Pin mit demselben modellbewussten Standard. **Ladder-Folding an** — T2 destilliert angesammelte T1-Zusammenfassungen (8000-Token-Masse, ≥3 Blöcke), T3 destilliert T2 (6000-Token-Masse, ≥2 Blöcke); die Engine zeigt dem Modell nie Wasserstand, Prozentsatz oder Fortschrittszahl — Details im Abschnitt „Automatisches Kontext-Trimming“ unten und in [docs/ladder-fold.md](./docs/ladder-fold.md).

**Out-of-the-Box-Anmerkungen**: ① dass Intent-Routing ab Werk unbrauchbar ist, ist Absicht — drei Schritte zum Einschalten (Klassifikator, Kandidaten, Schalter); ② das wirksame Auto-Fenster steht ab Werk auf 250000 — die Leitplanke garantiert 0.8×Fenster ≥ force (200000), die Kern-Komprimierlinie (200000) liegt also genau auf der Linie der weichen Übergabe (200000); ③ am spürbarsten ab Werk ist das Wasserstands-Trio: 80k verengt die Lesevorgänge / 100k strafft das Lesen / 200k übergibt automatisch (Dokument schreiben + Komprimierung) — ganz ohne Einstellungen.

## Speicher

Einstellungen → dsh-switchman → Tab **Speicher** (standardmäßig an: `memoryEnabled`) gibt dem Modell einen dauerhaften, dateibasierten Speicher. Einträge sind Markdown-Dateien mit YAML-Frontmatter unter `<DSH_HOME>/.dsh-switchman/memory/` — `projects/global/` für das überall Gültige und `projects/<key>/` je Projekt, wobei der Schlüssel aus dem Verzeichnisnamen des Repositories plus einem kurzen Hash des Git-common-Verzeichnisses besteht (linked Worktrees teilen ein Projekt; außerhalb eines Repositories gilt das Sitzungsverzeichnis). Jeder Eintrag hat einen Namen, einen Typ (`user`, `feedback`, `project`, `reference`, `other`), eine einzeilige Beschreibung und höchstens 4 KB Text. Solange das Feature an ist, trägt jeder Schritt einen kurzen Index der Einträge des aktuellen Projekts und der globalen — Name, Beschreibung, Typ, Herkunft und Datum, höchstens `memoryInjectMax` Zeilen (Standard `12`, `0` = keine) — und das Modell liest oder schreibt bei Bedarf mit `sw_memory_get`, `sw_memory_list`, `sw_memory_save` und `sw_memory_forget`: höchstens fünf Speicherungen pro Sitzung, und Inhalt, der nach einem Geheimnis aussieht, wird auf jedem Schreibweg abgelehnt. Ist `memoryAgentWrite` aus, ist der Speicher für den Agenten schreibgeschützt und nur dieser Tab bearbeitet.

Die **Speicherverwaltung** des Tabs listet die Einträge eines Projekts in drei Ansichten — **Abgelegt** (was das Modell sieht), **Noch abzulegen** (gespeichert, aber nicht injiziert: Was das Modell schreibt, landet hier und kommt erst in den Index, wenn es auf dieser Registerkarte abgelegt wird oder eine *spätere* Sitzung denselben Eintrag erneut speichert — erneutes Speichern in derselben Sitzung zählt nicht) und der **Papierkorb** — mit einer Checkbox je Zeile: Name anklicken zeigt den Text, **Anheften** / **Bearbeiten** / **Vergessen** in der Zeile — Vergessen braucht einen zweiten Klick und verschiebt den Eintrag in den **Papierkorb**, wo er wiederhergestellt oder endgültig gelöscht wird — und neue Einträge entstehen über **Neuer Eintrag** neben den Ansichten — das Formular öffnet sich auf Wunsch, klappt nach dem Speichern zu, und ein dort angelegter Eintrag ist sofort abgelegt (nicht angeheftet). Mehrere markierte Zeilen bearbeitet die Stapelleiste auf einmal — ablegen, das Ablegen aufheben, anheften, vergessen, wiederherstellen oder endgültig löschen; Vergessen und endgültiges Löschen verlangen einen zweiten Klick, und jede Anfrage trägt den Konfliktstempel ihrer Zeile. **Bearbeiten** öffnet auch den aufbewahrten Verlauf (die letzten fünf Versionen); eine Speicherung, die mit einem anderen Schreiber wettlaufte, wird als Konflikt abgelehnt statt zu überschreiben. Jede Änderung speichert für sich und macht die Seiten-Speichernleiste nicht dirty. Neue Routen unter `/api/dsh-switchman/memory`: `projects`, `trash` und `history` (`GET`), die Collection und `status` (`POST`), `item` (`GET` / `PUT` / `DELETE`), `restore` und `purge` (`POST`). `language` (`GET` / `PUT`) liest und setzt die Sprache einer Ebene. Die Zahlen der Auswahl stammen aus `projects`: Jede Zeile trägt `inbox` (noch nicht abgelegte Einträge), `memoryLanguage` (die Einstellung der Ebene: `""` nicht gesetzt, `auto` = das Modell entscheidet, oder ein Code der Whitelist) und `effectiveLanguage` (was für die Ebene gilt: die eigene Einstellung, sonst die globale; `""` = das Modell entscheidet). Die Einstellung ist eine Präferenz und kein Inhalt — ohne Stempel, letzter Schreibzugriff gewinnt — und wird als eine Zeile im Endkontext injiziert, damit der statische Kopfabschnitt byte-stabil bleibt.

## Projektordner

Einstellungen → dsh-switchman → Tab **Projektordner** (standardmäßig an: `projectFoldersEnabled`) macht dem Modell die Verzeichnisse bewusst, aus denen ein Workspace tatsächlich besteht. Ein DSH-Workspace hat ein Hauptverzeichnis, aber ein Projekt erstreckt sich oft über mehrere Repositories — das Frontend hier, die API dort, ein gemeinsam genutztes Paket woanders. Ordne diese Ordner dem Workspace zu und lege für jeden eine Zugriffsstufe fest:

- **Schreibgeschützt** — das Modell sieht und liest den Ordner in jeder Session; `edit`, `write`, `str_replace_editor`, `apply_patch` und `ssh_download` werden darin abgewiesen, und Befehle können ihn nicht als Arbeitsverzeichnis verwenden.
- **Bearbeitbar** — zusätzlich zu schreibgeschützt ist Schreiben erlaubt: Der Ordner wird als beschreibbare Wurzel der Session-Sandbox registriert (nach Fortsetzung oder Fork erneut), und Befehle dürfen aus ihm ausgeführt werden (`workdir` des Shell-Tools und Arbeitsverzeichnis eines neuen Terminals).

Jede Session enthält danach eine kurze `[SWITCHMAN:PROJECT-FOLDERS]`-Zeile mit dem Hauptverzeichnis und der Stufe jedes Ordners; Subagents übernehmen sie. Der Schalter wird mit der Seite gespeichert, die Liste darunter separat — **Ordner hinzufügen** öffnet den nativen Verzeichnisauswahldialog (ein Ordner, der dem Hauptverzeichnis entspricht oder es enthält, wird abgewiesen), Stufenmenü und **Entfernen** schreiben sofort. Hat ein anderer Tab gleichzeitig geändert, wird die Liste neu geladen statt überschrieben. Von DSH selbst an den Workspace angehängte Ordner (Umgebungsressourcen 0.4) erscheinen als **Bearbeitbar** und dienen nur der Wahrnehmung (DSH hängt sie selbst an; ihre Stufe wird hier nicht geändert). Das **Projektordner · N**-Abzeichen in der Session-Kopfzeile zeigt die Ordner der geöffneten Session (mit Pfaden und Stufen beim Überfahren) und öffnet diesen Tab.

Bekannte Einschränkungen: Die zwei Stufen bauen auf DSHs Alles-oder-nichts-Schreibwurzeln und den eigenen Schutzmaßnahmen des Plugins auf. Daher werden `cd <folder> && …` in einem Befehlstext, eine Shell-Umleitung oder `tee` in den Ordner, roher Dateisystemzugriff aus `cua_run_code` und die Windows-Prozessisolation bei **Schreibgeschützt** nicht verhindert; unbekannte MCP- oder Plugin-Tools liegen außerhalb der Guards; Sessions, deren Host ein eigenes Arbeitsverzeichnis festlegt, erhalten weder Grants noch Guards.

## Skills

„Einstellungen → dsh-switchman → **Skills**“ listet die Skills der nativen Skill-Verzeichnisse (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`) — direkt von der Platte gelesen, sodass ein überall hinzugefügter Skill sofort erscheint — dazu die Skills, die die globale Skill-Registry auflöst, und die mit dsh-switchman gebündelten — alle automatisch gefunden, nichts wird von Hand registriert. Jede Zeile hat einen Schalter: Ein Dateisystem-Skill wird ausgeschaltet, indem `disable-model-invocation` / `user-invocable` in sein eigenes Frontmatter geschrieben werden (Wieder Einschalten stellt wieder her, was die Datei vorher hatte; ein von Hand geschriebener Schalter wird nie entfernt), ein gebündelter dsh-switchman-Skill über die Plugin-Einstellungen; die Registry nimmt die Änderung selbst auf, sie gilt also ohne Neustart. **Mit dsh-switchman gebündelte Skills sind markiert und lassen sich nur ein- und ausschalten, nie löschen.** Ein Skill, den ein Plugin in der globalen Registry registriert, oder der an einem schreibgeschützten Ort liegt (ein Paket, das App-Bundle, `.system`), wird mit seiner Sperrursache angezeigt und kann hier nicht geändert werden. Skills, die ein Agent-Preset selbst hinzufügt — sein mitgeliefertes Skill-Verzeichnis und die Plugins darin, etwa `office` oder `computer-use` — gehören zu den Sitzungen dieses Presets und werden hier nicht aufgeführt.

Ein Klick auf den Namen zeigt Beschreibung, wann der Skill zu verwenden ist, Anbieter, Datei, wer ihn aufrufen darf, und seinen Text. Ein eigener Skill (unter einem beschreibbaren Skill-Verzeichnis) lässt sich in seiner Zeile **bearbeiten** (Beschreibung und Text; jeder andere Frontmatter-Schlüssel bleibt, wie er ist) oder **löschen** (die Schaltfläche verlangt einen zweiten Klick). **Neue Skills werden im Formular unterhalb der Liste erstellt**: ein Name aus Kleinbuchstaben, Ziffern und einfachen Bindestrichen, eine Beschreibung und der Markdown-Text; er wird als `~/.dsh/skills/<name>/SKILL.md` gespeichert und rückt sofort in die Liste auf. **Neu einlesen** liest die Registry erneut. Jede Änderung speichert für sich; das Speichern auf Seitenebene bleibt davon unberührt. Neue Routen unter `/api/dsh-switchman/`: `skills` (GET), `skills-toggle`, `skills-create`, `skills-update`, `skills-delete`.

## MCP-Server

Einstellungen → dsh-switchman → Registerkarte **MCP** verwaltet die MCP-Server von DSH – dieselbe Liste, die der native `mcp-manager` besitzt (stdio- und streamable-HTTP-Transport, Umgebung, Header, Timeouts, Tool-Laden); die Server bleiben damit in den nativen Einstellungen sichtbar und laufen weiter, wenn andere Registerkarten gespeichert werden. Die Registerkarte speichert für sich allein: Ihre Schaltfläche **Speichern** schreibt nur diese Liste, ungespeicherte Änderungen gelangen nie in das Speichern der Seite, und ein Punkt auf der Registerkarte markiert sie. **Testen** prüft einen Server direkt aus dem Formular, ohne ihn zu speichern (der Entwurf wird validiert und gestartet; das Ergebnis listet die Tools oder den Fehlergrund), ein gespeicherter Server lässt sich an Ort und Stelle **Neu starten**, und das Status-Abbild folgt dem Live-Zustand des Managers. Namen müssen `[A-Za-z0-9_-]{1,32}` entsprechen; lief eine Speicherung gegen einen anderen Schreiber, gibt es einen Konflikthinweis mit der aktuellen Liste statt einer Überschreibung.

Der Tab beginnt mit einem **Bestand aller MCP-Server, die dieses Profil deklariert** – Manager-Konfiguration, `@deepseek-ai/dsh-mcp-manager/server`-Zeilen und von Plugins registrierte Server – jeweils mit Quelle und Live-Status. Ein Konfigurationseintrag wird in seiner Zeile abgeschaltet, in einem Inline-Formular bearbeitet oder gelöscht; jede Änderung wird sofort mit demselben Konflikt-Fence einzeln gespeichert. Eine Server-Zeile wird hier bearbeitet, aber über ihr eigenes Feld „disabled“ abgeschaltet und nur gelöscht, wenn das Profil sie eingefügt hat; ein Server eines Plugins ist hier schreibgeschützt (Test und Neustart funktionieren, der Eintrag wird in der Konfiguration dieses Plugins verwaltet). **Neue Server werden im Formular unter dem Block hinzugefügt**: Eine neue Karte bleibt dort bis zu ihrem Speichern und wandert dann in den Bestand, wo sie von da an bearbeitet wird. Ein verbundener oder zuletzt erfolgreich getesteter Server trägt hinter seinem Namen ein grünes Häkchen, ein fehlschlagender ein rotes Ausrufezeichen; **Neu einlesen** liest die Liste sofort neu und sagt neben dem Button, ob es geklappt hat.

## Automatisches Kontext-Trimming

Lange Sessions bleiben günstig: verarbeitete Gesprächsbereiche werden zu kompakten deterministischen Zusammenfassungen gefaltet — vollautomatisch und ohne den Prompt-Cache des Anbieters zu brechen. An einer Leerlauf-Grenze wählt die Trim-Engine (`host/context-trim/`) die faltenswerten Bereiche, ein Nebenmodell schreibt die Zusammenfassung (nur unter Notfall-Druck greift stattdessen ein mechanischer Fold ohne Nebenmodell-Aufruf), und der Fold wird in den Fold-Zustand der Session committet. Von da an wird jede ausgehende Anfrage aus diesem Zustand neu aufgebaut — Zusammenfassungsblöcke ersetzen die gefalteten Bereiche, der lebende Tail bleibt unangetastet. Die gespeicherte Session wird nie umgeschrieben, und mitten im Stream passiert niemals etwas.

Automatisierungsstufen (`trimMode`):

- **`off`** — nur messen: Usage- und Cache-Hit-Sampling läuft weiter; kein Banner, keine Folds.
- **`advisory`** — das Session-Modell faltet selbst: die Tools `ctx_trim_fold` und `ctx_trim_status` plus der Protokollkopf werden dafür freigegeben. Erreicht der Sitzungsdruck `trimAdvisoryPercent` des effektiven Fensters, hängt die Engine einen einmaligen, angehefteten Fold-Hinweis als `user/message`-Suffix an das Ende der Live-Session-Surface an (nicht an den Systemkopf des Dispatchs) — bei Eskalation auf critical sofort erneut, unterhalb der Linie wird er entfernt. An der kritischen Linie führt die Engine selbst einen mechanischen Rettungs-Fold aus (90 s Abklingzeit, `trimCriticalRelief` = an).
- **`auto`** (Standard) — alles darüber hinaus plus automatische Folds an der Leerlauf-Grenze, in vier Stufen: eine Wachstumsschwelle (Zuwachs > `trimGrowthTokens`, gemessen ab dem Tiefpunkt nach dem letzten Fold — der Anker, der die Schwelle nach Folds auf hohem View-Stand scharf hält — UND ein zusammenhängender komprimierbarer Zuwachs ≥ `trimIncrementTokens`), eine Budgetlinie (`trimBudgetEnabled`, standardmäßig an: eine absolute Obergrenze von min(Pool-Budget, aktuell × `compressBudgetRatio`), die zwischen Druck und Wachstum sitzt und die Zuwachs-Untergrenze der Wachstumsschwelle teilt und Views auffängt, die ein bestätigter Fold über dem Budget zurückließ), eine Druckstufe (`trimPressurePercent` des Kontextfensters) und eine Notfallstufe (`trimEmergencyPercent` — ein mechanischer Fold mit eigener Abklingzeit).

Die Kern-Schlüssel stehen unten — der vollständige Satz (auch `trimAdvisoryRepeatMs`, `trimLadderEnabled` und die Ladder-Schwellen, `trimBudgetEnabled`, `compressBudgetRatio`, `trimProtectTaskIntent`) liegt unter Einstellungen → dsh-switchman; Defaults aus `host/config.js`:

| Schlüssel | Standard | Bedeutung |
| --- | --- | --- |
| `trimEnabled` | `true` | Hauptschalter. AUS deaktiviert Folds und Metriken komplett (der Listener wird zum reinen Durchreichen). |
| `trimMode` | `auto` | `off` nur messen / `advisory` modellgetriebene Folds / `auto` systemgetriebene Folds. |
| `trimGrowthTokens` | `22500` | Wachstumsschwelle: falte, wenn die ausgehende View seit dem letzten Fold so viel gewachsen ist. |
| `trimIncrementTokens` | `55000` | Schwellen-Begleiter: der zusammenhängende komprimierbare Zuwachs muss ebenfalls diese Größe erreichen. |
| `trimPressurePercent` | `45` | Druckstufe: falte, wenn die View-Nutzung diesen Prozentsatz des Kontextfensters erreicht. |
| `trimEmergencyPercent` | `90` | Notfallstufe: erzwungener mechanischer Fold (kein Nebenmodell-Aufruf) bei diesem Prozentsatz. |
| `trimAdvisoryPercent` | `50` | Advisory-Hinweislinie: bei diesem Prozent des effektiven Fensters erinnert die Engine das Modell, sofort mit `ctx_trim_fold` zu falten (nur advisory-Modus). |
| `trimAdvisoryCriticalPercent` | `80` | Critical-Hinweislinie: beim Überschreiten sofort erneuter Hinweis (Stufenwechsel), und die Critical-Stufe wiederholt alle 45 s statt des 120-s-`trimAdvisoryRepeatMs`-Throttlings derselben Stufe. |
| `trimWindowTokens` | `0` | Effektives Fensterlimit für die Stufenberechnung: gerechnet gegen min(Modellfenster, Limit). `0` = folgt `wmForceTokens`. |
| `trimCriticalRelief` | `true` | Advisory-Critical-Relief: an der Critical-Linie führt die Engine selbst eine mechanische (Emergency-artige) Faltung aus, 90 s Cooldown. |
| — | — | Trim-Prozente sind mit dem Kontextmesser am Eingabefeld nicht direkt vergleichbar: trim teilt den zuletzt bezahlten Prompt (max aus view/wire) durch das effektive Fenster (inkl. Limit), das Messgerät zeigt die projizierte nächste Prompt über das volle Modellfenster. |
| `trimProtectedTail` | `6` | Die letzten N Nachrichten werden nie gefaltet. |
| `trimMaxFoldsPerHour` | `30` | Fold-Takt-Obergrenze pro rollierender Stunde für Nebenmodell-Folds (Notfall-Folds ausgenommen). |
| `trimSideModel` | nicht gesetzt | Route des Zusammenfassungs-Nebenmodells. Leer = Provider/Modell der Session folgen, aber den Effort des Aufrufs nicht übernehmen; auch Ladder-Distillationen nutzen diese Route. Der Effort für Zusammenfassungen lässt sich separat festlegen; ohne Pin wird anhand der Modellmetadaten die niedrigste aktivierte Reasoning-Stufe gewählt, bei Modellen mit nur Ein/Aus off. Wird Reasoning nicht unterstützt oder sind keine Metadaten verfügbar, wird kein Effort gesendet und das Modell-/Adapter-Standardverhalten bleibt maßgeblich. |
| `trimFoldFallbackModel` | nicht gesetzt | Route, mit der der Fold den Zusammenfassungs-Versuch wiederholt; scheitert auch sie, degradiert ein Pressure-Fold zu mechanischem Folding. Leer = kein Fallback. Das Effort des manuell gewählten Fold-Fallback-Modells ist unabhängig; ohne Pin gilt dieselbe Metadaten-Empfehlung wie beim Zusammenfassungsmodell, ohne Metadaten der Modellstandard. Route mit Spielraum bei Cooldowns, Risikokontrolle und Concurrency wählen. |
| `trimStateDir` | nicht gesetzt | Überschreibt das Fold-Zustandsverzeichnis. Leer = `<dshHome>/.dsh-switchman/state/trim/`. |
| `surfaceFold` | `true` | Liefert committete Folds auf die Session-Oberfläche aus (Shadow-Price-Messereignis + `surfaceOp`-Replace-Ereignispaar). OFF behält die rein gesplicte View. |

**Trigger-Pfade.** Stufenprüfungen laufen an der Leerlauf-Grenze und — als Fallback für Hosts, auf denen Leerlauf-Status-Ereignisse nicht erreichbar sind — nach jedem Modell-Stream-Abschluss (auf eine Auswertung pro 60 s und Session gedrosselt). Jede Entscheidung — Folds wie No-ops gleichermaßen — wird als eine zeitgestempelte `key=value`-Zeile an `decisions.log` im Fold-Zustandsverzeichnis (siehe `trimStateDir`) angehängt und gibt Folds so eine Offline-Prüfspur; das Zeilenvokabular (`view-applied`, Fold-Entscheidungs-/Ergebniszeilen, `surface-replace`, `surface-replace skipped reason=…`) ist in [docs/context-trim.md](./docs/context-trim.md) katalogisiert.

**Leitungs-Wahrheit und stabiler Zustand.** Entscheidungszeilen tragen `view=<n>` und, sobald eine Antwort eingetroffen ist, `wire=<n>` — den echten Anbieter-Prompt (ungecachter Input + Cache-Read + Cache-Write, entnommen aus dem Usage-Event des Streams). Die View-Schätzung zählt nur das Messages-Array und liest immer um den festen Overhead kleiner als die Leitung (gemessen ≈ 17.3k: System-Prompt + Tool-Schemas + Persona); Druck- und Notfallstufe werten daher auf `max(view, wire)` aus, und nur `wire` ist eine Prompt-Größenmessung. In einem 150k-Fenster läuft der gemessene Sägezahn (echte Sessions, Defaults) direkt nach einem Fold auf Leitung ≈ 40–44k ↔ 64–97.5k beim nächsten (≈27%–65% des Fensters), ein Fold pro ~25k Rohwachstum, wobei die Obergrenze von der Druckstufe und nicht vom Fenster bei 97.5k festgehalten wird. Steigt `view`, ohne dass je eine `surface-replace`-Zeile erscheint, lies die Skip-Zeilen (`incomplete-seqs`, `no-service`, `compaction-lock`).

**Host-Kompaktions-Epochen.** Fold-Verweise sind an Nachrichten-IDs und Inhalts-Hashes verankert; ersetzt der Host selbst den erneut gesendeten Verlauf, veralten sämtliche Blöcke auf einmal: keiner findet mehr seine Position, die View fällt still auf den Rohverlauf zurück (fail-open — das Entscheidungsprotokoll vermerkt `view-applied applied=0`), und das Plugin verankert seine Wachstumsbaseline bei der nächsten Anfrage auf der Sicht nach der Kompaktion. Die Host-Kompaktion ist damit die Backstop-Trimschicht; die Plugin-Folds leisten die feingranulare Arbeit innerhalb einer Host-Epoche. Manche Dispatches übergeben vollständig eingefrorene Anfrage-Arrays oder Optionsobjekte (die aktuelle Agent-Loop friert die zusammengesetzten Anfragen tief ein); für sie meldet `injectView` das Ergebnis im Entscheidungsprotokoll: `nothing-to-apply` (keine lokalisierbaren Fold-Blöcke — der Rohverlauf IST die View), `in-place`/`swapped` (der Fold-View wurde ausgeliefert) oder `none` (ein Fold existierte, aber der eingefrorene Dispatch konnte ihn nicht tragen — auf die Leitung geht der Rohverlauf). **Surface Replace ist der Auslieferungsweg, wann immer er verfügbar ist** (`surfaceFold`, standardmäßig an): an der seriellen `agent/turn-stopping`-Grenze plus einem Idle-Sweep hängt das Plugin das host-typische Shadow-Price-Messereignis und EIN `user/message`-Ersatzereignis an, das `surfaceOp {op:'replace', startSeq, endSeq}` trägt und mit `sourceEventSeqs` jeden überdeckten Oberflächen-Knoten abdeckt — derselbe Mechanismus, den die Host-Kompaktion selbst nutzt —, sodass ein committeter Fold aus der Quellschicht auf die Leitung gelangt, eingefrorene Dispatches eingeschlossen. Solange die letzten Dispatches einer Session `none` vermerken, ist die View reines Messobjekt: Der Wasserstand liest stattdessen die vom Anbieter gemeldete Zählung (force-Stufe und Auto-Übergabe arbeiten weiter). Folds pausieren nur, wenn auch der Surface-Kanal unbenutzbar ist — ein dauerhafter Fähigkeits-Check (laufende Session, die `append`/`surface.nodes` bereitstellt, kein offenes Kompressions-Lock), nie ein Fenster nach Aktualität; ein Neustart friert die Engine dadurch nicht mehr ein. Das Trim-Banner markiert die Zeile nur dann mit `wire=raw`, wenn noch nie ein Fold-Block einen Surface-Ersatz ausgeliefert hat — eine Session mit ausgeliefertem Block bleibt so über Neustarts hinweg still. Hosts ohne den Surface-Mechanismus (oder mit ausgeschaltetem Flag) behalten genau dieses alte Verhalten.

**Wie Folds Cache-Hits bewahren.** Jeder Fold zahlt das Präfix einmal zurück; das Ziel sind amortisierte Kosten, keine perfekte Hit-Rate. Die Engine erzwingt den Cache-Vertrag: Folds sind append-only — die Frontier bewegt sich nur vorwärts, die eingefrorene Zone wird nie wieder angetastet; die View wird deterministisch aus (Historie, Fold-Zustand) neu aufgebaut, sodass das serialisierte Präfix zwischen Folds byte-identisch bleibt und der Anbieter-Cache weiter trifft; Fold-Grenzen trennen nie einen Assistant-Tool-Call von seinem Tool-Ergebnis; die letzten `trimProtectedTail` Nachrichten sind ausgenommen; und alles failt offen — ein interner Fehler wird zum Durchreichen, nie zur kaputten Anfrage.

**Komprimierungs-Arbitrage (seit 1.11.16 entfernt).** Die Preset-Level-Arbitrage mit `auto: false` schaltete die automatische Komprimierung von DSH still, damit context-trim der einzige semantische Trimmer blieb. Seit 1.11.16 nimmt das Bundle keinerlei Preset-Änderung vor, daher läuft die automatische Komprimierung von DSH (Drucklinie zwischen Schritten, Overflow-Retry, Komprimierung beim Modellwechsel) erneut als fabriknatives Sicherheitsnetz hinter der früheren, deterministischen Falt-Leiter des Trims; die Trim-Schicht verteidigt bereits Host-Komprimierungs-Epochen (ihre Baseline wird nach einer Komprimierung neu verankert und das Falten pausiert unter offener Komprimierungssperre). Manuelles `/compact` funktioniert weiter, und die Force-Stufen-Übergabe (sie leiht sich genau diesen manuellen Pfad) bleibt unberührt.

**Die Leiter (v1.11): gestuftes Folding T1/T2/T3.** Jeder Fold eines Rohbereichs erzeugt einen T1-Block. Wenn sich T1-Zusammenfassungen selbst ansammeln (≥8000 Tokens Zusammenfassungsmasse über ≥3 Blöcke), destilliert die Engine sie zu EINEM T2-Block; T2-Blöcke verdichten sich auf dieselbe Weise zu einem T3 — Sitzungen über Monate driften nicht mehr nach oben, weil der gefaltete Boden nicht mehr mit jedem Fold wächst. Konsumierte Blöcke werden deaktiviert (nie gelöscht), damit die Abdeckung ausdrückbar und das Ledger einsehbar bleibt. Die Destillation läuft über dasselbe Nebenmodell, im eigenen 120-s-Takt und massen-gesteuert, damit sie selten bleibt (jede Destillation schreibt die Leitung ab ihrem Anker neu — die Massenschwellen halten diese Kosten bewusst selten).

**Nichts sickert zum Modell durch.** Die Engine teilt dem Session-Modell nie Wasserstand, Füllprozent, Fenstergröße oder Wachstumszahl mit — die Einschätzung bleibt in der Aufgabe verankert (einem Modell, das „du bist bei 20 %“ hört, verankert auf „sieht gesund aus“ und verweigert das Folding). Was das Modell auf Wunsch sehen DARF, ist `ctx_trim_status`: konkrete komprimierbare Bereiche mit ihren echten Größen. Die gesamte Messung lebt in `decisions.log` und im Badge der Einstellungsseite — Kanäle für Menschen. Der Druck-Hinweis im Advisory-Modus ist die bewusste Ausnahme: Im `advisory`-Modus steuert das Modell den Fold, deshalb nennt die Engine ihm Druck und Fold-Linie durchaus, auf dem expliziten Instruktions-Kanal.

**Fork-Vererbung.** Eine geforkte Session (Subagent-Fork) erbt den Fold-Zustand des Elternteils per Copy-on-Fork — aber nur, wenn der Elter-Zustand existiert und die Historie des Kindes die Frontier des Elternteils tatsächlich auflöst; andernfalls startet das Kind sauber. Eine Vererbung pro Kind, idempotent über Neustarts.

**Der Wasserstand liest die View.** Das Wasserstand-Banner meldet die Token-Zahl der ausgehenden View (das, was das Modell nach dem Falten tatsächlich sieht) statt der gespeicherten Zählung — eine stark gefaltete Session pinnt den Wasserstand damit nicht mehr auf der harten Stufe fest.

## Funktionsweise

- Die Host-Hälfte (`index.js` + `host/`) injiziert die byte-stabilen System-Prompt-Abschnitte (Sprache / Spuren / Wasserstands-Protokoll / Teams) plus die Live-Wasserstandszeile über den Runtime-Context-Snapshot am Ende (ein Kanal, der nur anhängt, statt den Prompt-Kopf umzuschreiben — der Prompt-Cache des Providers bleibt intakt), dazu das Lese-Budget samt Enforcement-Doppeltor und vier Slash-Befehle (das ctx-Trio + `/vision`). Gespeicherte Einstellungen wirken ab der nächsten Prompt-Montage — kein Neustart. In PTC-Sessions (programmatische Tool-Aufrufe) rendert der PTC-Guard den letzten Abschnitt und wiederholt, dass jedes genannte Tool innerhalb eines `run_code`-Programms aufzurufen ist (`await tools.name(args)`); das macht `unknown tool`-Ablehnungen deutlich unwahrscheinlicher, wenn Doktrinen oder Skill-Kataloge Tools direkt beim Namen nennen (eine Abschwächung auf Prompt-Ebene, keine harte Garantie).
- Die Client-Hälfte (`client.js`) rendert die Einstellungsseite, das ⚡-Abzeichen und die ◇-Modellmarkierung in der Session-Kopfzeile und die Live-Anzeige während einer Übergabe; Konfigurations-Snapshots werden über die Host-Routenfamilie gelesen und geschrieben.
- Der Eintrag „Switchman“ (der Name lokalisiert sich nach der Sprache der Oberfläche) in der Startseiten-Seitenleiste öffnet dieselbe Einstellungsseite mit einem Klick als Zentral-Panel; der ursprüngliche Einstellungszugang bleibt.
- `cordis.patch.yml` enthält seit 1.11.16 nur noch die Insert-Zeile: das Bundle verändert keines der Werks-Presets — die Self-First-Doktrin wird zur Laufzeit als statische Systemprompt-Sektion injiziert (`switchman:doctrine`, Ordnung 10200, der Slot des früheren Persona-Suffix), erreicht damit jede Session, eigene Presets eingeschlossen, und ein DSH-Preset-Upgrade kann die Session-Erzeugung nie wieder brechen. Die Agent-Teams-Werkzeuge selbst stammen aus dem Werks-Bundle und schalten sich mit dem Team-Modus automatisch scharf.

## Hinweise zur Wartung

- Seit 1.11.16 gibt es nach einem DSH-Upgrade nichts mehr nachzuziehen: das Bundle trägt keine Preset-Overrides, daher können Werks-Preset-Änderungen es nicht brechen (die Wartung vor 1.11.16 — die replizierten Pluginlisten nach jeder Preset-Änderung neu zu synchronisieren — geht mit ihnen in den Ruhestand).
- Die Protokollzeilen (alle `[SWITCHMAN:*]`-Tags: LANG, POOLS, POOLS-FEEDBACK, POOLS-DIFF, WATERMARK, TEAMS, CONSTRAINTS, SKILLS, TRIM, PTC, PTC-LEDGER, VISION, HANDOVER, HANDOVER-REFRESH) sind bewusst englisch und byte-stabil — nicht lokalisieren.
- `npm pack --dry-run` muss die auditierte Form behalten (89 Dateien / ~771 kB gepackt, ~2,4 MB entpackt, Stand 1.16.0). `docs/` bleibt außerhalb des Pakets (es steht nicht in `package.json files`), während alle 11 README-Dateien (Englisch plus die 10 `README.*`-Übersetzungen) von npm immer mitgeliefert werden.
- **Null Laufzeit-Abhängigkeiten — eine harte Invariante.** Host-seitige Pakete (`@deepseek-ai/schemastery`, cordis, …) werden ausschließlich als `peerDependencies` deklariert, und das laufende DSH bedient sie aus seiner eigenen Kopie. Ein gewöhnlicher `dependencies`-Eintrag wird physisch in den Profil-Arbeitsbereich installiert (`<profile>/node_modules/…`), wo er die Host-Kopie für jedes andere im Profil ansässige Plugin verdrängt — genau das hat den Plugin-Markt von dshmarket zum Absturz gebracht, als 1.7.0 schemastery als Abhängigkeit mitführte (zwei schemastery-Instanzen in einem Prozess; die Schemas des Marktes passten nicht mehr zum Host). `scripts/validate.mjs` schlägt fehl, sobald ein `dependencies`-Eintrag wieder auftaucht — Installieren, Aktualisieren oder Entfernen von dsh-switchman kann also nie anfassen, was dshmarket oder ein anderes Community-Bundle zur Laufzeit auflöst.

## Danksagung

Das gestufte Folding-Design (T1/T2/T3) wurde von [billion-context](https://github.com/ranxianglei/billion-context) inspiriert — danke für die Open-Source-Veröffentlichung der Idee.

## Downloads

Alle npm-Downloads seit der ersten Veröffentlichung, kumuliert — gezeichnet aus der offiziellen [npm-Downloads-API](https://api.npmjs.org/) und täglich von GitHub Actions aktualisiert ([Diagrammskript](scripts/downloads-chart.mjs)):

![Kumulierte npm-Downloads für dsh-switchman seit dem ersten Release](docs/assets/downloads.svg)

## License

MIT
