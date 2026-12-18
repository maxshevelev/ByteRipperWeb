@source-sha b8c17023109b3e08a4e98e2ff5d85f68853cdbb7ab98a589d53a3ed7fc5fe1cf
# Einstellungen

> **Ablage ▸ Einstellungen…** [[edition:im Menü der Symbolleiste||im Menü]] — das, was sich das Programm merkt.

[[edition:Die Einstellungen öffnen sich auch mit [[key:settings]], sofern der Browser diese Kombination nicht für sich behält.||Die Einstellungen öffnen sich auch mit [[key:settings]].]]

- **Allgemein** — was das Programm tut, nicht wie es aussieht, in [[edition:drei durch Linien getrennten Gruppen. Die erste bestimmt||vier durch Linien getrennten Gruppen. Die erste ist **Arbeitsbereich beim Start wiederherstellen**: Wird das Programm erneut geöffnet, kehren die Dateien in den Bereichen so zurück, wie sie verlassen wurden — die angezeigte Adresse, Cursor und Auswahl, die Lesezeichen, die Segmente, die Fragment-Bereiche und die Werkzeugbereiche ([[topic:workspace|Der Arbeitsbereich]]). Im Auslieferungszustand ist sie ausgeschaltet. Die zweite bestimmt]], wie Unterschiede für **Nächster / Vorheriger Unterschied** gruppiert werden ([[topic:colors|Was die Farben bedeuten]]). [[edition:Die zweite||Die dritte]] sind die Rückfragen vor Änderungen, welche die Länge der Datei verändern ([[topic:editing|Bytes bearbeiten]]); sie sind voreingestellt, und es ist dieselbe Einstellung wie das Kästchen „Nicht mehr fragen“ in den Dialogen selbst. [[edition:Die dritte||Die vierte]] ist **Anonyme Nutzungsstatistik senden**, [[edition:ab dem ersten Aufruf der Seite||nach der Installation]] eingeschaltet ([[topic:usage-statistics|Nutzungsstatistik]]).
- **Darstellung** — das Aussehen des Programms und die Sprache seiner Oberfläche, in drei durch Linien getrennten Gruppen. Die erste legt die nichtproportionale Schrift, ihre Größe und die Zeilenhöhe der Hex-Ansicht fest sowie, ob das Programm dem Erscheinungsbild [[edition:des Browsers||des Systems]] folgt oder stets hell oder dunkel ist; ein Vergrößern und Verkleinern gibt es als Einstellung nicht: [[edition:der Seitenzoom des Browsers ist der Zoom||der Zoom ist **Darstellung ▸ Vergrößern**, **Verkleinern** und **Tatsächliche Größe**]] ([[topic:navigation|Bewegen]]). Die zweite bestimmt die Anordnung der Bereiche und die Wortbreite der Hex-Ansicht. Die dritte wählt die Sprache: English, Русский, Deutsch oder Українська, oder die Sprache [[edition:des Browsers||des Systems]]. Die Umstellung gilt sofort und ohne Neuladen: [[edition:eine neu geladene Seite||ein neu geladenes Fenster]] würde nach jedem offenen Dump erneut fragen. Firmware-Begriffe bleiben in jeder Sprache englisch, weil Datenblätter und Werkzeuge sie so nennen.
- **Kurzbefehle** — auf welche Tasten die Menübefehle reagieren: ein mitgeliefertes Profil („Standard“ oder HxD) oder ein eigener Satz ([[topic:keyboard-shortcuts|Kurzbefehle]]).
- **Textdecodierung** — die Codierung, mit der die Textspalte gelesen wird.
- **Suchmuster** — die benannten Suchmuster und der Ordner, über den sich die Bibliothek zwischen mehreren Installationen abgleichen lässt ([[topic:search|Bytes und Text finden]]).
- [[edition:||**Agent** — ob sich Agenten mit ByteRipper verbinden dürfen, und der Text, mit dem ein Client-Programm eingerichtet wird ([[topic:agent|Mit einem Agenten arbeiten]]). Nur in der Windows-Anwendung.]]
- [[edition:||**Codeanalyse** — ob Codeanalysen von einem Analyseserver gelesen werden, dazu Adresse und Token des Servers ([[topic:code-analyses|Codeanalysen und der Analyseserver]]). Nur in der Windows-Anwendung.]]

## Wo die Einstellungen liegen

**[[edition:In diesem Browser, auf diesem Rechner||In dieser Installation, auf diesem Rechner]]** — nicht in einem Konto und nicht in einer Datei, die man kopieren kann. Daraus folgt:

- [[edition:Alle geöffneten Tabs der Seite lesen dieselben Einstellungen||Alle Fenster der Anwendung lesen dieselben Einstellungen]]: Eine Änderung in einem gilt sofort auch in den übrigen. Dasselbe gilt für **Ablage ▸ Benutzte Dokumente** und die Liste der letzten Suchen.
- [[edition:Ein anderer Browser, ein anderer Rechner oder ein privates Fenster||Eine andere Installation oder ein anderer Rechner]] beginnen bei den Voreinstellungen.
- [[edition:Das Löschen der Website-Daten||Das Löschen der Daten der Anwendung]] löscht die Einstellungen mit, samt Lesezeichen und Musterbibliothek.
- [[edition:Einen Reiter „Dateitypen“ gibt es hier nicht: Womit eine `.bin` geöffnet wird, ist Sache des Betriebssystems, und einer Webseite wird diese Aufgabe nicht angeboten.||Einen Reiter „Dateitypen“ gibt es hier nicht: Womit eine `.bin` geöffnet wird, ist Sache des Betriebssystems.]]

Die Einstellungen gelten für den ganzen Arbeitsbereich, nicht für einen Bereich: die gewählte Schriftgröße gilt für beide Dumps.
