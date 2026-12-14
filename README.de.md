# dsh-switchman

[English](./README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | **Deutsch** | [Italiano](./README.it.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

> **Die Switchman-Familie**, gleicher Autor, gleiche Dispositions-Philosophie: [opencode-switchman](https://github.com/mrzturn/opencode-switchman) (das OpenCode-Original) · [zcode-switchman](https://github.com/mrzturn/zcode-switchman) (die ZCode-Portierung) · **dsh-switchman** (dieses Repo, die DeepSeek-Harness-Edition).

![dsh-switchman — der Kontext-Wasserstand stellt die Weichen und wirft jede Aufgabe in die richtige Spur](docs/assets/hero.svg)

> Dem Kontext einen Wasserzähler geben; jede Aufgabe findet ihre Spur von selbst.

## Warum dsh-switchman?

Wer lange mit DSH arbeitet, ärgert sich über zwei Dinge. Erstens werden Sessions mit der Zeit schwer: Die Historie bläht den Kontext auf Hunderttausende Token, das Modell vergisst, wird langsam und teuer, und ein manuelles /compact verliert Details. Zweitens erledigt das Hauptmodell alles selbst — Dateien nachschlagen, Tests laufen lassen, Daten abgleichen —, obwohl der Großteil dieser Arbeit auf ein billigeres Modell gehörte.

dsh-switchman ist ein Plugin für [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). Nach der Installation bleibt das Hauptmodell selbst am Werk — nur eben klüger: es wählt seine Gefechte aus, delegiert Kleinkram in billige Spuren und lässt dringende oder schwere Arbeit per Intent-Routing beim passenden Modell landen, und wo es wirklich darauf ankommt, greift es selbst an; es schält Ballast ab und destilliert das Wesentliche — verdauten Gesprächsverlauf faltet es zu kompakten Zusammenfassungen, der Wasserstand überwacht jeden Ausgabenposten, und der Kontext bleibt leicht unterwegs; und wenn Delegieren wirklich angebracht ist — Kontext-Hygiene, eine zweite Perspektive oder dein ausdrücklicher Wunsch —, kann es stehende Teamkollegen an Bord holen, die sich auf einem gemeinsamen Task-Board mit anpacken, während es sich auf Disposition und Abnahme zurückzieht; ein Team bildet es nie allein, weil viel zu tun ist. Es ist kein neues Modell, sondern ein Dispositionsregelwerk an DSH plus eine Einstellungsseite — und es tut zehn Dinge:

**1. Automatisches Kontext-Trimming: die Session wird länger, die Kosten bleiben flach.** Ein manuelles `/compact` wartet auf dich, verliert Details und durchschlägt den Prompt-Cache des Anbieters. Die Trim-Engine automatisiert das alles: verdaute Abschnitte der Unterhaltung werden an Leerlauf-Grenzen zu kompakten deterministischen Zusammenfassungen gefaltet (ein Side-Model schreibt sie; unter Notfalldruck wird mechanisch ohne Modellaufruf gefaltet), und jeder ausgehende Request wird fortan aus dem Fold-State neu gebaut — Zusammenfassungsblöcke vertreten die gefalteten Bereiche, der lebende Schwanz bleibt wortwörtlich stehen. Das gespeicherte Sitzungslog wird nie umgeschrieben, und der laufende Stream wird nie angetastet. Folds hängen nur an und der Neuaufbau ist deterministisch, daher bleibt der serialisierte Präfix zwischen Folds byteidentisch und der Anbieter-Cache trifft weiter; jeder interne Fehler fällt im Fail-Open zur transparenten Durchreichung zurück — nie ein kaputter Request. Vier vollautomatische Stufen (Wachstumsschranke / Budgetlinie / Druck / Notfall), plus ein Advisory-Modus, in dem das Modell selbst faltet — die Mechanik steht unten im Abschnitt „Automatisches Kontext-Trimming“.

**2. Kontext-Wasserstand: lange Sessions platzen nicht.** Jede Runde zählt die Session-Tokens in Echtzeit; drei Stufen schrauben sich hoch: 80k (soft, einstellbar) mahnt „zeit zu delegieren“; 100k (hard) strafft das Einzellese-Budget und lenkt auf den Abschluss; 200k (force) übergibt automatisch — das Übergabedokument wird geschrieben (das append-only Sitzungslog ist dabei die vollständige Sicherung), der Kontext komprimiert, die Session geweckt und läuft weiter, ohne dass die Aufgabe abreißt. Auch Hintergrund-Subagents, die im Moment der Übergabe noch laufen, gehen nicht verloren: id, Aufgabe und Report-Pfad landen im Übergabedokument; die fortgesetzte Session weiß, wo sie Reports abholt, und vergibt nichts doppelt; jeder Subagent trägt zusätzlich eine eigene harte Obergrenze und verlässt nach seinem HANDOFF-Summary die Bühne. Der Wasserstand liest den View nach dem Trimming — das, was das Modell wirklich sieht —, deshalb bleibt eine stark gefaltete Session nicht mehr auf den hohen Stufen hängen. Passt dir die Automatik nicht: `/ctx-pause` stoppt alle Aktionen (die Messung läuft weiter), `/ctx-resume` holt alles jederzeit zurück — nach einem Neustart kommt es auch von selbst wieder; `/ctx-handover` startet dieselbe Übergabe auf Zuruf, ohne auf die Obergrenze zu warten.

**3. Intent-Routing: die Nachricht kommt, das Modell rückt an seinen Platz.** „Auto (Intent-Routing)“ für die Session gewählt, stuft ein kleines Klassifikator-Modell jede Nutzernachricht ein und lässt sie beim am besten passenden Kandidaten landen — jeder Kandidat trägt eine einzeilige Fähigkeitsnotiz als Entscheidungshilfe. Der Entscheid gilt für die jeweilige Runde: Bei zu geringem Vertrauen oder noch offenem Cache-Fenster bleibt das aktuelle Modell in Verwendung (sein Prompt-Cache zahlt weiter); gewechselt wird erst, wenn das Vertrauen hoch genug ist oder das aktuelle Modell nicht unter den Kandidaten steht. Der Wechsel geschieht still auf der Aufrufebene — keine „Modell gewechselt“-Geräusche in der Session —, während ein Chip über dem Eingabefeld die aktuelle Route und das Vertrauen live zeigt. Entscheidungsmodelle wie allgemeine Chatmodelle taugen gleichermaßen als Klassifikator; Kandidaten, Schwellen und Cache-Fenster sind immer nur eine Einstellungsseite entfernt.

**4. Agent Teams: vom Einzelkämpfer zum Team.** Standardmäßig an — die Team-Doctrine ist direkt nach der Installation aktiv; willst du solo bleiben, schaltest du sie einfach aus. Zwei unabhängige Schalter auf der Einstellungsseite: **Agent-Teams** injiziert die Team-Doctrine (Self-first-Orchestrierung: Arbeit bleibt standardmäßig in dieser Sitzung, Delegieren nur für Kontext-Hygiene oder eine zweite Perspektive + gestufte Verifikation + Task-Board-Disziplin) und aktiviert DSHs Agent Teams automatisch — das Hauptmodell kann stehende Teamkollegen an Bord holen (`spawn_teammate`), Aufgaben aufs gemeinsame Task-Board legen (`team_task_*`) und Teamkollegen anschreiben. Wann ein Team gebildet wird, folgt klarer Disziplin: Jede Runde wird an drei strukturellen Constraint-Tags gemessen — parallelisierbare Teilaufgaben, Berechtigungsgrenzen, Fähigkeitslücken; treffen mindestens zwei zu, ist die strukturelle Voraussetzung für ein stehendes Team erfüllt — ob überhaupt delegiert wird, entscheidet weiterhin die Self-first-Regel, und wenn delegiert wird, ist das Team der bevorzugte Kanal; sonst bleibt der einzelne Subagent-Dispatch der Standardweg, sobald eine Delegation gerechtfertigt ist, und Teams entstehen nur auf ausdrücklichen Wunsch; Aufgabengröße, Leseumfang und Kontextdruck sind nie Gründe zum Delegieren. Ausgeschaltet verschwinden die Team-Klauseln spurlos, und Tools werden laufenden Sessions nie entzogen. **Subagent-Modell-Whitelist-Sync** schreibt die Union aller sechs Pools komplett in die Autorisierungs-Whitelist von DSH — switchman ist die alleinige Wahrheitsquelle, keine Doppelkonfiguration (wirksam als Snapshot je neuer Session).

**5. Sechs Dispatch-Pools: das richtige Modell für jede Arbeit.** Economy (Massen-Kleinkram), Mechanical (Schablonen-Umformung), Main (tägliche Codearbeit), Hard (schwere Schlussfolgerungen und große Refactorings), Vision (Bilder), Review (unabhängige Prüfung). Auf der Einstellungsseite kreuzt man Kandidaten an, ordnet Prioritäten, vergibt Noten S/A/B/C und nagelt je Route einen Reasoning-Aufwand fest — das Aufwand-Dropdown führt die Stufen, die das Modell tatsächlich beherrscht, nicht generische drei. Im Prompt jeder Runde steckt eine `[SWITCHMAN:POOLS]`-Empfehlungstabelle; nach der wird vergeben. Drei Enforcement-Modi: aus / Empfehlung / enforce (enforce = Modelle außerhalb der Pools werden glatt abgelehnt).

**6. Sprachpräferenzen: einmal fragen, für immer merken.** Je ein Dropdown für Antworten, Code-Kommentare und Dokumente; Geltungsbereich global oder je Projekt (`.switchman/lang.json`). Leer lassen geht auch — beim ersten Einsatz wird einmal in der Sprache deiner DSH-Oberfläche gefragt, danach hält sich jede Session daran.

**7. Oberflächensprache: das Plugin selbst spricht mit.** Oben auf der Einstellungsseite, im Bereich „Oberfläche“, sitzt das Dropdown „Oberflächensprache“ (Setting-Schlüssel `uiLocale`): Auto (folgt der Sprache der DeepSeek-Harness-App; Werkseinstellung: Vereinfachtes Chinesisch) oder jede eingebaute Oberflächensprache nach Wahl — die Optionen erscheinen stets als Eigenname der Sprache, unübersetzt. Umgeschaltet wird nur die Oberfläche des Plugins selbst (Abzeichen, Home-Panel, Einstellungsseite), nie die Sprache der DSH-App: die Auswahl ist sofortige Live-Vorschau ohne Neustart, wird nach dem Speichern gemerkt und beim nächsten Start wiederhergestellt, und jeder Fehler fällt auf die App-Sprache zurück; die Wörterbücher liegen vollständig im Plugin-Bundle, kein Download.

**8. Gestufte Verifikation: jede Änderung wird geprüft.** Änderungen über 20 Zeilen gehen an einen Tester; über 300 Zeilen oder an Kern- / Sicherheits- / Datenkonsistenz-Logik zusätzlich an einen unabhängigen Reviewer. Das Review-Modell wird am Modell des „Agents, der den Diff geschrieben hat“ verankert und möglichst vermieden; wenn der Pool es nicht hergibt, wird im Ergebnis DOWNGRADED deklariert. Ein „nutz kein Team“ genügt — sofort wieder Einzeltäter.

**9. `/vision`: reine Textmodelle kriegen trotzdem Bilder.** Kann das Hauptmodell keine Bilder lesen, lehnt DSH Bildnachrichten an der Tür ab. Bild einfügen, `/vision was ist an diesem Bild falsch` eintippen — das Bild geht an ein Modell aus dem Vision-Pool, das Urteil kommt in die laufende Session zurück. Über dem Eingabefeld steht vorab „das aktuelle Modell kann keine Bilder lesen“; wird der direkte Bildversand abgelehnt, wird die Nachricht automatisch als `/vision` umgeschrieben und erneut gesendet — kein manueller zweiter Versuch. Ohne konfigurierten Vision-Pool verweigert der Befehl und weist auf die Einstellungen.

**10. Korrektur-Feedback für gescheiterte Edits: Der fehlgeschlagene Edit erklärt sich selbst.** Schlägt eine literale Ersetzung (`edit` / `str_replace_editor`) mit „old_str nicht gefunden“ oder „mehrere Treffer“ fehl, diagnostiziert das Plugin die Datei an Ort und Stelle (nur lesend, schreibt niemals), fängt den nativen Fehler ab und liefert stattdessen selbstkorrigierendes Feedback: fehlt der old_str wirklich (die Datei hat sich seit dem Lesen geändert) oder hat ihn nachgestellter Leerraum / Einzugs-Drift getäuscht (mit exaktem Korrektur-Anker); bei Mehrfachtreffern wird jede Fundstelle mit Zeilennummer und begrenzten Auszügen zitiert; für das `edit`-Werkzeug gibt es zusätzlich den `replace_all`-Hinweis; nach dem dritten gleichartigen Fehlschlag an derselben Datei kommt eine Zeile „Strategie wechseln“. Standardmäßig an (`editFeedbackEnabled`); die Diagnose ist Best-Effort — jeder interne Fehler lässt den nativen Fehler unangetastet durch.

Auch mit nur einem Modell lohnt sich die Installation — automatisches Trimming, Wasserstandskontrolle und gestufte Verifikation hängen nicht von der Modellzahl ab; lange Single-Model-Sessions profitieren genauso. Intent-Routing entfaltet seine Wirkung erst mit mehreren Modellkandidaten — lass es aus, bis du die Truppe erweiterst.

## Mitgelieferte Skills

- **db-query** — Nur-Lese-Prüfung für MySQL / Redis: SQL-Abgleiche fahren, Cache-Keys / TTL nachschlagen, Konsistenz über Datenbanken hinweg prüfen; jede Schreiboperation wird abgelehnt. Vor der ersten Nutzung einmalig initialisieren (siehe unten).
- **git-commit-message** — erzeugt regelkonforme Commit-Texte; nur Text, nie git.
- **requirement-docs** — der einheitliche Standard für Anforderungsanalyse / PRD / Design-Dokumente; Ergebnisse werden nach `docs/requirements-and-design/` archiviert.

## Schnellstart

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

   ![Die Konfigurationsseite von dsh-switchman im Überblick: Oberflächensprache, Sprachpräferenzen, sechs Dispatch-Pools, Fähigkeits-Ranking und Enforcement-Modus, Team-Schalter, Kontext-Wasserstand und Befehle](docs/assets/conf-interface-de.png)

   - **Oberfläche** — die Oberflächensprache des Plugins selbst. Im Screenshot steht das Dropdown auf „Deutsch“ — eine Live-Vorschau des Umschaltens; der Auslieferungs-Standard ist Auto (folgt der App-Sprache von DSH). Eine gewählte Sprache schaltet die Seite sofort um und wird nach dem Speichern gemerkt; jederzeit zurück auf Auto.
   - **Sprachen** — die Sprachen der Agent-Ergebnisse. Der Geltungsbereich steht im Screenshot auf „Global (dieses Profil)“ (je Projekt ebenfalls möglich, jedes liest `.switchman/lang.json`); die drei Dropdowns Antwort / Code-Kommentare / Dokumente stehen im Screenshot alle auf Deutsch, jedes angezeigt als „Eigenname (Tag)“ — z. B. „Deutsch (de)“ — mit einer Statuszeile „aktuell: …“ darunter. Alle drei leer lassen geht auch — beim ersten Einsatz wird einmal gefragt, danach gemerkt.
   - **Dispatch-Pools** — sechs Karten in zwei Reihen zu drei: oben Economy / Mechanical / Main, unten Hard / Vision / Review. Kandidaten je Provider ankreuzen; ein Haken bei „manuelle Reihenfolge“ macht daraus eine nummerierte Prioritätsliste, sortiert mit ↑ ↓ ✕; je Route lässt sich der Reasoning-Aufwand festnageln (Standard „wie Spur“). Die Zusammenfassungszeile oben aktualisiert live — im Screenshot: „4/6 Pools konfiguriert · 2 gerankt · Modus Empfehlung“.
   - **Fähigkeits-Ranking + Enforcement-Modus** — die Vereinigung der gewählten Modelle über alle sechs Pools, nach Fähigkeit sortiert, das stärkste zuerst (im Screenshot glm-5.3 auf S und glm-5.3-flash auf A verankert), umsortier- und kürzbar; Enforcement-Modus Empfehlung / enforce (enforce = Modelle außerhalb der Pools werden glatt abgelehnt).
   - **Agent-Teams** — die zwei Schalter für Team-Modus und Whitelist-Sync, beide standardmäßig an; im Screenshot an, mit Sync-Statuszeile unter dem Schalter.
   - **Kontext-Wasserstand** — die drei Schwellen (im Screenshot 80000 / 100000 / 200000), das Einzellese-Budget (3500), das Verhalten der Hard-Stufe (drosselnd durchlassen / blockieren), der Schalter für die Auto-Übergabe und die eigenen Obergrenzen der Subagents — alles in diesem Bereich. Unten die Befehlszeile: `/ctx-pause` Eingriffe pausieren · `/ctx-resume` fortsetzen · `/ctx-handover` Übergabedokument schreiben und sofort übergeben (die Session wird erst an eine Leerlauf-Grenze geführt und dann komprimiert — das Ergebnis kann ein paar Minuten dauern).
   - **Intent-Routing** — der Hauptschalter, die Small-Model-Route des Klassifikators, der Klassifikatortyp (chat / systemone), die eigene Kandidatenliste (je Eintrag eine Zeile Fähigkeitsbeschreibung), Cache-Fenster / Vertrauensschwelle / Klassifikations-Timeout / Verlaufsbudget und ein optionales Fallback-Modell. Eingeschaltet erscheint in der Modellauswahl der lokalisierte Eintrag „Automatisch (Intent-Routing)“, und der Status-Chip über dem Eingabefeld zeigt Routing-Modell und Vertrauen.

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

**Kontext-Wasserstand**: soft `80000` / hard `100000` / force `200000` Token; Einzellese-Budget `3500`; Verhalten bei Budgetüberschreitung `cap` (kürzen mit Warnung); `wmAutoHandover` = an (bei force Übergabedokument schreiben + Komprimierung, automatisch); die harte Obergrenze für Subagents = an (gemeinsame 200k).

**Agent Teams**: `teamsMode` = an; `syncWhitelist` = an (die beiden Schalter sind unabhängig voneinander).

**Korrektur-Feedback für Edit-Fehler**: `editFeedbackEnabled` = an (schreibt native Fehler der Edit-Werkzeuge mit rein lesender Diagnose um; aus gehen native Fehler unverändert durch).

**Intent-Routing** (ab Werk unbrauchbar; nötig sind Klassifikator + mindestens ein Kandidat + der Hauptschalter): `intentEnabled` = aus (ist er aus, bleibt der Auto-Eintrag verborgen, und Sessions, die bereits Auto gewählt hatten, laufen über die Fallback-Kette); Klassifikator-Route nicht gesetzt; Klassifikatortyp `chat`; Kandidatenliste leer (die mitgelieferten Kategorien nehmen erst mit eingetragenem Modell am Routing teil); Cache-Fenster `300` s / Umschalt-Vertrauensschwelle `80` / Klassifikations-Timeout `60000` ms; Verlauf `6` Nachrichten / `1200` Zeichen; `intentContextWindow` = `250000`.

**Kontext-Trimming**: `trimEnabled` = an; `trimMode` = `auto` (Hinweise + Fold-Werkzeuge + automatische Folds an der Leerlauf-Grenze: Wachstumsschwelle / Budgetlinie / Druck / Notfall); Wachstumsschwelle `22500` + Zuwachs `55000` Tokens; Budgetlinie an (Kompressionsziel = aktuell × `0.5`, begrenzt durch das Pool-Budget); Druck `45%` / Notfall `90%`; Advisory-Hinweis `50%` / `80%`; geschütztes Ende `6` Nachrichten; Fold-Takt-Obergrenze `30` pro Stunde; Nebenmodell nicht gesetzt (erbt das Session-Modell) — Details im Abschnitt „Automatisches Kontext-Trimming“ unten.

**Out-of-the-Box-Anmerkungen**: ① dass Intent-Routing ab Werk unbrauchbar ist, ist Absicht — drei Schritte zum Einschalten (Klassifikator, Kandidaten, Schalter); ② das wirksame Auto-Fenster steht ab Werk auf 250000 — die Leitplanke garantiert 0.8×Fenster ≥ force (200000), die Kern-Komprimierlinie (200000) liegt also genau auf der Linie der weichen Übergabe (200000); ③ am spürbarsten ab Werk ist das Wasserstands-Trio: 80k mahnt zur Delegation / 100k strafft das Lesen / 200k übergibt automatisch (Dokument schreiben + Komprimierung) — ganz ohne Einstellungen.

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

**Host-Kompaktions-Epochen.** Fold-Verweise sind an Nachrichten-IDs und Inhalts-Hashes verankert; ersetzt der Host selbst den erneut gesendeten Verlauf, veralten sämtliche Blöcke auf einmal: keiner findet mehr seine Position, die View fällt still auf den Rohverlauf zurück (fail-open — das Entscheidungsprotokoll vermerkt `view-applied applied=0`), und das Plugin verankert seine Wachstumsbaseline bei der nächsten Anfrage auf der Sicht nach der Kompaktion. Die Host-Kompaktion ist damit die Backstop-Trimschicht; die Plugin-Folds leisten die feingranulare Arbeit innerhalb einer Host-Epoche. Manche Dispatches übergeben vollständig eingefrorene Anfrage-Arrays oder Optionsobjekte (die aktuelle Agent-Loop friert die zusammengesetzten Anfragen tief ein); für sie meldet `injectView` das Ergebnis im Entscheidungsprotokoll: `nothing-to-apply` (keine lokalisierbaren Fold-Blöcke — der Rohverlauf IST die View), `in-place`/`swapped` (der Fold-View wurde ausgeliefert) oder `none` (ein Fold existierte, aber der eingefrorene Dispatch konnte ihn nicht tragen — auf die Leitung geht der Rohverlauf). **Surface Replace ist der Auslieferungsweg, wann immer er verfügbar ist** (`surfaceFold`, standardmäßig an): an der seriellen `agent/turn-stopping`-Grenze plus einem Idle-Sweep hängt das Plugin das host-typische Shadow-Price-Messereignis und EIN `user/message`-Ersatzereignis an, das `surfaceOp {op:'replace', startSeq, endSeq}` trägt und mit `sourceEventSeqs` jeden überdeckten Oberflächen-Knoten abdeckt — derselbe Mechanismus, den die Host-Kompaktion selbst nutzt —, sodass ein committeter Fold aus der Quellschicht auf die Leitung gelangt, eingefrorene Dispatches eingeschlossen. Solange die letzten Dispatches einer Session `none` vermerken, behandelt das Plugin die View als reines Messobjekt: Der Wasserstand liest stattdessen die vom Anbieter gemeldete Zählung (force-Stufe und Auto-Übergabe arbeiten weiter), Fold-Zyklen pausieren, statt Summarizer-Aufrufe zu verbrennen, und das Trim-Banner markiert die Zeile mit `wire=raw` (folds not shipping; watermark reads the tally); Hosts ohne den Surface-Mechanismus (oder mit ausgeschaltetem Flag) behalten genau dieses alte Verhalten.

**Wie Folds Cache-Hits bewahren.** Jeder Fold zahlt das Präfix einmal zurück; das Ziel sind amortisierte Kosten, keine perfekte Hit-Rate. Die Engine erzwingt den Cache-Vertrag: Folds sind append-only — die Frontier bewegt sich nur vorwärts, die eingefrorene Zone wird nie wieder angetastet; die View wird deterministisch aus (Historie, Fold-Zustand) neu aufgebaut, sodass das serialisierte Präfix zwischen Folds byte-identisch bleibt und der Anbieter-Cache weiter trifft; Fold-Grenzen trennen nie einen Assistant-Tool-Call von seinem Tool-Ergebnis; die letzten `trimProtectedTail` Nachrichten sind ausgenommen; und alles failt offen — ein interner Fehler wird zum Durchreichen, nie zur kaputten Anfrage.

**Komprimierungs-Arbitrage (seit 1.11.16 entfernt).** Die Preset-Level-Arbitrage mit `auto: false` schaltete die automatische Komprimierung von DSH still, damit context-trim der einzige semantische Trimmer blieb. Seit 1.11.16 nimmt das Bundle keinerlei Preset-Änderung vor, daher läuft die automatische Komprimierung von DSH (Drucklinie zwischen Schritten, Overflow-Retry, Komprimierung beim Modellwechsel) erneut als fabriknatives Sicherheitsnetz hinter der früheren, deterministischen Falt-Leiter des Trims; die Trim-Schicht verteidigt bereits Host-Komprimierungs-Epochen (ihre Baseline wird nach einer Komprimierung neu verankert und das Falten pausiert unter offener Komprimierungssperre). Manuelles `/compact` funktioniert weiter, und die Force-Stufen-Übergabe (sie leiht sich genau diesen manuellen Pfad) bleibt unberührt.

**Fork-Vererbung.** Eine geforkte Session (Subagent-Fork) erbt den Fold-Zustand des Elternteils per Copy-on-Fork — aber nur, wenn der Elter-Zustand existiert und die Historie des Kindes die Frontier des Elternteils tatsächlich auflöst; andernfalls startet das Kind sauber. Eine Vererbung pro Kind, idempotent über Neustarts.

**Der Wasserstand liest die View.** Das Wasserstand-Banner meldet die Token-Zahl der ausgehenden View (das, was das Modell nach dem Falten tatsächlich sieht) statt der gespeicherten Zählung — eine stark gefaltete Session pinnt den Wasserstand damit nicht mehr auf der harten Stufe fest.

## Funktionsweise

- Die Host-Hälfte (`index.js` + `host/`) injiziert die byte-stabilen System-Prompt-Abschnitte (Sprache / Spuren / Wasserstands-Protokoll / Teams) plus die Live-Wasserstandszeile über den Runtime-Context-Snapshot am Ende (ein Kanal, der nur anhängt, statt den Prompt-Kopf umzuschreiben — der Prompt-Cache des Providers bleibt intakt), dazu das Lese-Budget samt Enforcement-Doppeltor und vier Slash-Befehle (das ctx-Trio + `/vision`). Gespeicherte Einstellungen wirken ab der nächsten Prompt-Montage — kein Neustart.
- Die Client-Hälfte (`client.js`) rendert die Einstellungsseite, das ⚡-Abzeichen und die ◇-Modellmarkierung in der Session-Kopfzeile und die Live-Anzeige während einer Übergabe; Konfigurations-Snapshots werden über die Host-Routenfamilie gelesen und geschrieben.
- Der Eintrag „Switchman“ (der Name lokalisiert sich nach der Sprache der Oberfläche) in der Startseiten-Seitenleiste öffnet dieselbe Einstellungsseite mit einem Klick als Zentral-Panel; der ursprüngliche Einstellungszugang bleibt.
- `cordis.patch.yml` enthält seit 1.11.16 nur noch die Insert-Zeile: das Bundle verändert keines der Werks-Presets — die Self-First-Doktrin wird zur Laufzeit als statische Systemprompt-Sektion injiziert (`switchman:doctrine`, Ordnung 10200, der Slot des früheren Persona-Suffix), erreicht damit jede Session, eigene Presets eingeschlossen, und ein DSH-Preset-Upgrade kann die Session-Erzeugung nie wieder brechen. Die Agent-Teams-Werkzeuge selbst stammen aus dem Werks-Bundle und schalten sich mit dem Team-Modus automatisch scharf.

## Hinweise zur Wartung

- Seit 1.11.16 gibt es nach einem DSH-Upgrade nichts mehr nachzuziehen: das Bundle trägt keine Preset-Overrides, daher können Werks-Preset-Änderungen es nicht brechen (die Wartung vor 1.11.16 — die replizierten Pluginlisten nach jeder Preset-Änderung neu zu synchronisieren — geht mit ihnen in den Ruhestand).
- Die Protokollzeilen (alle `[SWITCHMAN:*]`-Tags: LANG, POOLS, POOLS-FEEDBACK, POOLS-DIFF, WATERMARK, TEAMS, CONSTRAINTS, SKILLS, TRIM, PTC, PTC-LEDGER, VISION, HANDOVER, HANDOVER-REFRESH) sind bewusst englisch und byte-stabil — nicht lokalisieren.
- `npm pack --dry-run` muss die auditierte Form mit 72 Dateien / ~550 kB behalten (~1,7 MB entpackt; `docs/` ist ausgeschlossen).

## Downloads

Alle npm-Downloads seit der ersten Veröffentlichung, kumuliert — gezeichnet aus der offiziellen [npm-Downloads-API](https://api.npmjs.org/) und täglich von GitHub Actions aktualisiert ([Diagrammskript](scripts/downloads-chart.mjs)):

![Kumulierte npm-Downloads für dsh-switchman seit dem ersten Release](docs/assets/downloads.svg)

## License

MIT
