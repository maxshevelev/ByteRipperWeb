@source-sha 8f35efdca34a198988b8c8544082cb6c3ae47b27a30e7d66879759c9cf073eeb
# Code-Bereich

> Ein Modul als Code gelesen: seine Funktionen, das ASM-Listing, das dekompilierte C und die Bytes, auf die ein Befehl zeigt.

**Mit Code öffnen** im Baum [[topic:tool-uefi|UEFI-Struktur]] öffnet ein Modul, für das der Speicher eine Analyse enthält. Links steht der Navigator, eine Seitenleiste mit dem Code des Moduls; oben steht die ausgewählte Funktion als ASM oder C, unten stehen die Bytes des Moduls. Der Bereich dient nur zum Lesen; Bytes werden im Dump bearbeitet.

Oben im Navigator stehen der Name des Moduls und die Revision seiner Analyse, zum Beispiel **(r14)**. Zu den Analysen und ihrem Speicherort siehe [[topic:code-analyses|Codeanalysen und der Analyseserver]].

## Der Navigator

Der Umschalter oben im Navigator bestimmt dessen Inhalt:

- **Code** — Funktionen, Typen, Peripherieregister, Variablen und Konstanten des Moduls.
- **Zeichenketten** — die im Modul gefundenen Zeichenketten und ihre Adressen.
- **POST** — die Werte, die das Modul an Port 0x80 schreibt und die eine POST-Karte anzeigt, jeweils mit der sendenden Funktion. **Wert unbekannt** und **Port unbekannt** kennzeichnen Stellen, an denen möglicherweise ein Code gesendet wird, der sich nicht bestimmen ließ.
- **Status** — Aufrufe, die einen Statuscode über `ReportStatusCode` melden können. Es sind Kandidaten, kein gesichertes Ergebnis.
- Interfaces (Pfeile nach oben und unten) — siehe unten.
- Suche (Lupe) — siehe unten.

Ein Klick auf eine Zeile zeigt ihre Stelle im Code oder in den Bytes. Das Filterfeld unten im Navigator schränkt die Liste ein. **Namen kopieren** im Kontextmenü einer Zeile unter **Code** kopiert deren Namen.

Drei Schaltflächen unten im Navigator legen die Ordnung von **Code** fest:

- **Nach Adresse** — die Funktionen in der Reihenfolge, in der sie im Modul liegen.
- **Aufrufbaum** — die Funktionen, über die die ausgewählte Funktion aufgerufen wird, und die Funktionen, die sie selbst aufruft. **Nur diesen Weg anzeigen** im Kontextmenü lässt einen Weg stehen, **Alle Wege anzeigen** stellt die übrigen wieder her.
- **Nach Gruppen** — der Code nach Aufgaben gegliedert, etwa eine Einschaltsequenz oder der Treiber eines Geräts. Das (i) nach dem Gruppennamen öffnet die Beschreibung der Gruppe. Auf die Gruppen folgen **Sonstige** (Code ohne Gruppe), **Stubs** (Funktionen ohne Wirkung) und **Gemeinsame Bibliotheken**.

**Gemeinsame Bibliotheken** enthält Funktionen und Typen, die das Modul mit anderen Modulen teilt, etwa aus **EDK2** oder **AMD AGESA**. Ihre Namen, Kommentare und ihr C stammen aus dem Bibliotheksregister; für alle Module mit demselben Code gilt dieselbe Beschreibung.

## Stand der Analyse

Der Kreis neben dem Modulnamen zeigt, wie weit das Modul insgesamt analysiert ist: leer — nur automatisch analysiert, halb gefüllt — teilweise analysiert, gefüllt — vollständig analysiert.

Im Navigator tragen Funktionen, Typen, Register, Variablen und Konstanten ein Symbol mit einem Buchstaben: `f` — Funktion, `T` — Typ, `I/O` — Peripherieregister, `V` — Variablen, `C` — Konstanten. Das Aussehen des Symbols zeigt, wie weit dieses Element analysiert ist:

- gefüllt, mit weißem Buchstaben — vollständig analysiert;
- orange umrandet — teilweise analysiert;
- rot umrandet — nur vom Dekompiler verarbeitet; statt eines Namens steht eine Bezeichnung wie `FUN_…`;
- grau umrandet — das Modul enthält keinen Code dieser Funktion.

Was noch fehlt, steht im Hinweis unter dem Mauszeiger. Der schmale Streifen oben im Navigator zeigt den Anteil jeder Stufe am ganzen Modul; Bibliotheksfunktionen sind darin blau, Stubs grau.

## Code lesen

**ASM** und **C** über dem Code schalten zwischen dem Assembler-Listing und dem dekompilierten C um. Typen, Variablen und Konstanten gibt es nur als C. Die aktuelle Zeile ist mit einem Band markiert, das sich mit den Pfeiltasten bewegen lässt.

- Ein Klick auf einen Namen hebt alle Stellen hervor, an denen er vorkommt. **Bearbeiten ▸ Weitersuchen** (**[[key:findNext]]**) und **Bearbeiten ▸ Rückwärts suchen** (**[[key:findPrevious]]**) führen von Stelle zu Stelle, **Esc** hebt die Hervorhebung auf.
- Ein Klick auf eine Konstante, einen Typ, ein Feld einer Struktur oder eine globale Variable öffnet außerdem eine Erläuterung: den Wert oder die Definition und die Bedeutung des Namens.
- Ein Klick auf eine aufgerufene Funktion zeigt ihre Signatur und ihren Zweck sowie **Zur Funktion** und **Verwendungen anzeigen**.
- **Strg**-Klick führt zur Definition: zur aufgerufenen Funktion, zur Variablen, zum Typ, zur Konstante oder zum Sprungziel.
- **Darstellung ▸ Zurück** (**[[key:back]]**) und **Darstellung ▸ Vorwärts** (**[[key:forward]]**) führen zu den besuchten Stellen.
- Das Kontextmenü enthält **Kopieren** und je nach Name **Gehe zu Definition**, **Verwendungen anzeigen** oder **Im Dump zeigen**; der letzte Befehl wählt die Bytes einer Variablen, einer Zeichenkette oder einer GUID aus.

Namen und Kommentare sind ein Ergebnis der Codeanalyse, nicht der Quelltext des Herstellers. Die Zeile `/* WARNING: Removing … unreachable blocks */` bedeutet, dass der Dekompiler Code weggelassen hat, den er für unerreichbar hält. Ein Klick darauf listet die Adressen dieser Blöcke auf; das ASM-Listing enthält sie vollständig.

## Beschreibung des Moduls

**Beschreibung**, die Schaltfläche mit dem Buch neben dem Modulnamen, öffnet die Beschreibung des ganzen Moduls: Zweck, Arbeitsweise, angesprochene Hardware, gemeldete Codes und noch Ungeklärtes. Ein Modul mit Beschreibung wird mit dieser geöffnet. Ein Klick auf einen Funktionsnamen im Text öffnet die Funktion, die Spalte links führt zu den Abschnitten. Zurück zum Code führt dieselbe Schaltfläche oder ein Klick in den Navigator. Liegen Übersetzungen der Beschreibung vor, legt die Liste in der ersten Zeile der Beschreibung die Sprache fest; die Wahl gilt für alle Module.

## Suchen

**Bearbeiten ▸ Suchen** (**[[key:find]]**) durchsucht das C der angezeigten Funktion oder, solange sie geöffnet ist, die Beschreibung.

**Bearbeiten ▸ In allen Funktionen suchen** (**[[key:findInFunctions]]**) oder die Lupe oben im Navigator durchsucht das ganze Modul. **Return** startet die Suche. **In der Beschreibung**, **Im Code** und **In Kommentaren** legen fest, wo gesucht wird. Ein Klick auf eine Ergebniszeile öffnet die Stelle.

## Verwendungen

**Verwendungen anzeigen** listet alle Stellen des Moduls auf, an denen ein Name definiert, aufgerufen, gelesen oder geschrieben wird. Der Befehl steht im Kontextmenü eines Namens im C und einer Zeile unter **Code** sowie in der Erläuterung, die ein Klick auf einen Namen öffnet. Ein Klick auf eine Zeile öffnet die Stelle; **✕** neben dem Namen führt zur Suche zurück.

## Revisionen

Eine Analyse wird in Revisionen veröffentlicht. Die Leiste unter dem Code vergleicht die angezeigte Funktion oder die geöffnete Beschreibung mit einer früheren Revision, die in der Auswahl festgelegt wird. Entferntes ist rot, Hinzugekommenes grün hinterlegt. **Zurücksetzen** oder **Kein Vergleich** stellt die normale Ansicht wieder her. Während eine Revision geladen wird, zeigt die Leiste dies an; lässt sich die Revision nicht lesen, nennt sie den Grund.

Was eine neue Revision geändert hat, ist im Navigator mit **Neu** markiert, und eine geänderte Funktion öffnet sich im Vergleich mit der Revision, in der sie zuletzt gelesen wurde. Ein gelbes Hinweisfeld über dem Code führt die Änderungen auf, die im C nicht zu sehen sind. Die Markierung entfällt, sobald nach dem Lesen der Funktion eine andere gewählt wird; **Markierungen „Neu“ entfernen**, die Schaltfläche mit dem Auge unten im Navigator, entfernt alle Markierungen auf einmal.

## Interfaces

Der Tab „Interfaces“ zeigt, wovon das Modul abhängt und was es bereitstellt:

- **Abhängigkeitsausdruck** — die [[term:depex|Bedingung]] für den Start des Moduls: die PPIs und Protokolle, die vorher installiert sein müssen.
- Die Interfaces, die das Modul [[term:module-installs|installiert]], [[term:module-locates|sucht]] und [[term:module-notified-of|erwartet]]. Eine aufgeklappte Zeile nennt Zweck und GUID; ein Klick auf das Interface öffnet die Stelle im Code.

## EC-Firmware

Bei der Firmware eines EC-Controllers enthält der Umschalter anstelle von **Zeichenketten**, **POST**, **Status** und Interfaces andere Tabs: **IRQ** — Interrupts, **Host** — Host-Befehle, **RAM** — Felder des EC-RAM, **SMBus** — Geräte an SMBus und I2C, **GPIO** — Pins und ihre Signale, **Daten** — der Datenbereich im Flash.

Die Details der ausgewählten Zeile stehen unter der Liste; blaue Adressen führen zum Code. Eine kursive Zeile ist eine Schlussfolgerung der Analyse und nicht unmittelbar aus dem Code gelesen. Die Zahl in Klammern nach einem Pin, **GPF0(85)**, ist seine Nummer am Gehäuse des Chips.

Die Zeile über der Liste gibt an, ob die Analyse des Abschnitts abgeschlossen ist, und ihr (i) nennt, was noch nicht geprüft wurde. **Zeile als TSV kopieren** im Kontextmenü kopiert eine Zeile für eine Tabellenkalkulation.

Wurde der Bereich aus einem Dump des Controller-Chips geöffnet, kann **Daten** auch die in diesem Dump gespeicherten Werte und ihre Bedeutung anzeigen.

## Anmerkungen

**Anmerkung hinzufügen…** im Kontextmenü einer Navigatorzeile oder eines Befehls im Listing versieht diese Stelle mit einer Anmerkung ([[topic:notes|Anmerkungen]]).

## Verbindung zum Server

Liegen die Analysen auf einem Analyseserver, zeigt eine Wolke in der Symbolleiste den Zustand der Verbindung: grau — verbunden, bernsteinfarben — das Signal des Servers verspätet sich, rot — die Verbindung ist unterbrochen. Ohne Verbindung ist nur bereits geladener Code lesbar. Ein Klick auf die Wolke öffnet den Tab **Analyseserver**.
