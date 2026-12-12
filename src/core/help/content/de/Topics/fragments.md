@source-sha 577afcbdb7bb0b4b6bc1ce70dae84b3365d930847004db45325cc0c1e2f50cdb
# Fragment-Bereiche: ein Stück eines Dumps als eigene Datei

> Einen Teil eines Images entnehmen, als eigene Datei bearbeiten und zurückschreiben.

Ein Teil eines Images, den ein [[topic:tools-overview|Werkzeugbereich]] bereitstellt — eine Region, ein Volume, ein Modul, der entpackte Rumpf einer Sektion —, öffnet sich als **Fragment-Bereich**: ein Bereich, der sich von unten über den Dump schiebt, aus dem der Teil stammt.

Die Quelle bleibt darüber sichtbar. Eingeklappt wird das Fragment zu einer Pille im Dock am unteren Rand des Arbeitsbereichs. Ein Dock dient dem ganzen Arbeitsbereich: Es enthält die Teile, die aus beiden geöffneten Images entnommen wurden[[edition:, und die Hilfe selbst, die dasselbe Dock benutzt.||. Die Hilfe, die Anmerkungen und das Agent-Fenster gehören nicht dazu: In der Windows-Anwendung hat jedes von ihnen ein eigenes Fenster.]]

Ein Fragment trägt den Namen dessen, was geöffnet wurde – des Knotens oder der Zone –, und sonst nichts: Weder der Name des Dumps noch die Art, wie die Bytes umgewandelt wurden, wird angehängt. Der Rumpf eines Knotens mit Kopf heißt wie der Knoten, gefolgt von *body* – in jeder Sprache englisch, wie im Namen einer gespeicherten Datei. Eine Sektion der Datei eines Moduls heißt zuerst nach dem Modul, denn der eigene Name einer Sektion – *Raw*, *PE32 image* – ist in jedem Modul derselbe: Ihr Rumpf heißt `SecCore ▸ Raw`, der Rumpf einer Image-Sektion nach dem Format des Images, `SecCore ▸ PE32`, und die ganze Sektion mit ihrem Kopf `SecCore ▸ Raw with header`. Beim ersten Sichern wird ein Fragment unter seinem Namen mit der Endung *.bin* angeboten. Haben die Bytes einen Codec durchlaufen, zeigt die Pille hinter dem Namen des Fragments den Namen dieses Codecs – **LZMA**, **XOR** mit Schlüssel, **bzip2** –; unter dem Mauszeiger erscheint dieselbe Erläuterung wie beim Abzeichen in der Kopfzeile des Bereichs (siehe unten). Ein Fragment, das aus einem solchen Fragment geöffnet wird – etwa ein Knoten einer entpackten Sektion –, trägt denselben Codec-Namen, denn seine Bytes sind ebenso wenig die der Datei selbst wie die des Fragments, aus dem es stammt. Eine Pille ohne dieses Abzeichen enthält die Bytes der Datei selbst.

Es ist immer nur ein Panel oben. Ein anderes hochzuholen klappt das bisherige ein[[edition:; deshalb räumt die geöffnete Hilfe einen Teil weg, statt ihn zu verdecken.||.]]

## Was ein Fragment unterstützt

- Lesen und Suchen wie in einer gewöhnlichen Datei, mit eigenen Adressen ab null statt mit den Adressen, die der Teil in der Quelle einnimmt.
- Bearbeiten.
- **In der Quelle aktualisieren**, im Kopfmenü des Bereichs selbst, schreibt die geänderten Bytes zurück in den Bereich, aus dem sie stammen, als einen einzigen Widerrufsschritt im Quelldokument. Klappen Sie den Bereich ein, und die Änderung steht schon da, im Dump dahinter. Sobald sich das Fragment von dem unterscheidet, mit dem es geöffnet wurde, zeigt seine Kopfzeile unmittelbar hinter dem Namen der Quelle die Schaltfläche **Geändert** mit einem Pfeil-nach-unten-Symbol, die dasselbe tut; ein Dialog meldet dann, was geschrieben wurde und dass „Widerrufen“ im Quelldokument es zurücknimmt.
- Sichern als eigene Datei, wenn der entnommene Teil gebraucht wird und nicht die geänderte Quelle. Was das in diesem Browser heißt, steht in [[topic:saving|Sichern]].

[[edition:Ein Fragment kann sein Panel auch verlassen und zu einem Bereich werden. Ziehen Sie seine Pille aus dem Dock auf die freie Hälfte der Seite oder auf die Mitte eines Bereichs – in diesem Tab oder in einem anderen Tab von ByteRipper –, und das Fragment wird zu diesem Bereich; mit gedrückter Alt-Taste (Wahltaste am Mac) entsteht dort stattdessen eine Kopie. Das Menü der Pille selbst bietet **In neuem Tab öffnen** an; damit wechselt das Fragment in einen neuen Browser-Tab. Dasselbe bewirkt die Schaltfläche mit dem Fenster, dessen oberes Drittel gefüllt ist, am rechten Ende der Kopfzeile des Panels. Die Verknüpfung bleibt dabei erhalten: Die Kopfzeile des Bereichs nennt weiterhin das Dokument, aus dem die Bytes stammen, **In der Quelle aktualisieren** schreibt sie dorthin zurück, und ein Klick auf dessen Namen holt den Tab nach vorn, in dem es geöffnet ist. Eine Kopie hat keine Verknüpfung.||Ein Fragment kann sein Panel auch verlassen und zu einem Bereich eines Fensters werden. Ziehen Sie seine Pille aus dem Dock auf die freie Hälfte eines Fensters – dieses oder eines anderen – oder auf die Mitte eines Bereichs, und das Fragment wird zu diesem Bereich; mit gedrückter Alt-Taste (Wahltaste am Mac) entsteht dort stattdessen eine Kopie. Das Menü der Pille selbst bietet **In neuem Tab öffnen** an: Das Fragment wandert in einen neuen Tab hinter dem letzten. Dasselbe bewirkt die Schaltfläche mit dem Fenster, dessen oberes Drittel gefüllt ist, am rechten Ende der Kopfzeile des Panels. Eine Pille, die auf dem Streifen über den Bereichen losgelassen wird, tut dasselbe. Die Verknüpfung bleibt dabei erhalten: Die Kopfzeile des Bereichs nennt weiterhin das Dokument, aus dem die Bytes stammen, **In der Quelle aktualisieren** schreibt sie dorthin zurück, und ein Klick auf dessen Namen holt den Tab nach vorn, in dem es geöffnet ist. Eine Kopie hat keine Verknüpfung.]]

## Eigene Minimap, eigener Werkzeugbereich, eigene Suchleiste

Ein Fragment-Bereich ist eine eigenständige Lesefläche und nicht eine zweite Ansicht der Quelle; er hat dieselben drei Instrumente wie der Arbeitsbereich:

- **Eine eigene Minimap.** **Darstellung ▸ Minimap einblenden** ([[key:minimap]]) und die Taste ganz rechts in der Symbolleiste wirken auf den jeweils vordersten Bereich, sodass die Spalte neben einem Fragment das Fragment selbst abbildet: dessen Lesezeichen, dessen Segmentstreifen und die Zonen, die ein Werkzeug darin veröffentlicht hat. Ein Bereich öffnet sich mit ausgeblendeter Minimap, unabhängig davon, was der Arbeitsbereich zeigt; die Taste in der Symbolleiste zeigt an, ob die Minimap des vordersten Bereichs eingeblendet ist.
- **Ein eigener Werkzeugbereich.** Das Menü **Werkzeuge** und die Werkzeugtaste der Symbolleiste wirken ebenso auf den vordersten Bereich, und das dort geöffnete Werkzeug liest die Bytes des Fragments. Es ist an dieses eine Fragment gebunden: Wo sich ein Werkzeug im Arbeitsbereich auf jede der geöffneten Dateien richten lässt, hat eines im Bereich eine einzige und bietet keinen Wechsel an.
- **Eine eigene Suchleiste.** [[key:find]] öffnet im vordersten Bereich eine Suchleiste oberhalb des Fragment-Dumps. Sie durchsucht ausschließlich das Fragment; Muster und Groß-/Kleinschreibung werden unabhängig von der Suchleiste des Arbeitsbereichs eingestellt ([[topic:search|Bytes und Text finden]]).

## Wenn das Zurückschreiben abgelehnt wird

Vor dem Schreiben werden die folgenden Bedingungen geprüft, und das Programm nennt die, an der es scheitert:

- **Die Quelle ist geschlossen**, oder jener Bereich enthält jetzt eine andere Datei. Die Verbindung führt zum geöffneten Dokument und nicht zu einem Pfad — einer Seite wird ein Pfad gar nicht erst genannt, also lässt er sich nicht festschreiben und später wiederfinden.
- **Die Quelle ist schreibgeschützt.**
- **Die Länge hat sich geändert.** Ein kopierter Teil wird genau in seiner eigenen Länge zurückgeschrieben; die Bytes dahinter zu verschieben steht dem Fragment nicht zu. Eine Änderung, welche die Länge verändert hat, wird deshalb abgelehnt.
- **Die Quelle hat sich geändert**, nachdem das Fragment geöffnet wurde. Das ist keine Ablehnung, sondern eine Rückfrage: Das Programm fragt, bevor es überschreibt.
- **Der PSP nimmt das Image möglicherweise nicht an.** Ein Fragment aus dem BIOS-Image, das ein [[term:amd-psp|AMD PSP]] selbst entpackt, lässt sich erneut komprimieren. Wie sich der Dekompressor des PSP verhält und auf welche Weise der PSP die Integrität des ursprünglichen zlib-Blocks prüft, ist jedoch nicht bekannt; ob der PSP das geänderte Image annimmt, lässt sich daher nicht sicher sagen. Das Programm lehnt hier nicht ab, sondern überlässt die Entscheidung dem Anwender: **Trotzdem aktualisieren** komprimiert das Image erneut und schreibt es an die Stelle des ursprünglichen. Das entpackte Image muss seine Größe behalten, da das BIOS-Verzeichnis diese Größe angibt und nicht neu geschrieben wird. Nimmt der PSP das Image nicht an, startet die Platine unter Umständen nicht mehr; sichern Sie deshalb vorher eine Kopie des Original-Dumps.

## Entpackte Fragmente

Eine komprimierte UEFI-Sektion lässt sich **entpackt** öffnen. Angezeigt werden dann nicht die in der Datei gehaltenen Bytes, sondern das, wozu sie sich entfalten. Nach dem Bearbeiten und Zurückschreiben wird die Sektion neu komprimiert und das Image um die entstandene Größe herum neu gelegt. Das Ergebnis gleicht dem Original des Herstellers auch dann nicht Byte für Byte, wenn nichts geändert wurde, da ein anderer Kompressor aus derselben Eingabe eine andere Ausgabe erzeugt.
## Was das Abzeichen in der Kopfzeile besagt

Ein Fragment enthält nicht immer die Bytes der Datei so, wie sie dort liegen. Eine entpackte Sektion enthält das, wozu sich die Sektion entfaltet; ein dekodiert geöffneter Lenovo-[[term:lenv|LENV]]-Block zeigt seine Einträge im Klartext. Ein solches Fragment hat neben seinem Namen ein Abzeichen, das angibt, wie seine Bytes zur Datei stehen; unter dem Mauszeiger erscheint die vollständige Erläuterung.

- **LZMA**, **Tiano**, **EFI 1.1** und die übrigen Kompressionsverfahren: Die Bytes wurden entpackt, und **In der Quelle aktualisieren** packt sie mit demselben Verfahren wieder.
- **Struktur**: ein Volume, eine Datei oder eine Sektion des Images. Beim Aktualisieren wird das Image um diesen Teil herum neu angeordnet, seine Länge kann sich also ändern.
- **XOR** mit Schlüssel: Die Bytes wurden dekodiert; beim Aktualisieren werden sie wieder kodiert und die Prüfsumme neu berechnet.
- **Unkodiert**: ein LENV-Block, der unkodiert gespeichert ist. Beim Aktualisieren wird nur seine Prüfsumme neu berechnet.
- **Nur lesbar**: Die Bytes wurden durch eine Umformung gewonnen, die das Programm nicht umkehren kann; sie lassen sich nicht zurückschreiben.
- **Zusammengesetzt**: Die Bytes stammen aus mehreren Stellen der Datei – den Chunks einer Datei des ME-Dateisystems – und stehen in der Reihenfolge, in der die Datei gelesen wird. Beim Zurückschreiben kommen sie an dieselben Stellen, die Bytes dazwischen bleiben unverändert; die Länge kann sich nicht ändern.

Ein Fragment ohne Abzeichen ist eine einfache Kopie: Seine Bytes sind die der Datei und werden unverändert zurückgeschrieben.

## Ein Fragment als UEFI-Teilbaum

Ein Fragment, das aus einem Knoten des Baums [[topic:tool-uefi|UEFI-Struktur]] geöffnet wurde, enthält die Bytes dieses Knotens; auf dem Fragment geöffnet, zerlegt UEFI-Struktur sie daher als eigenes Image: Was der Baum im Bereich zeigt, ist der Teilbaum unter jenem Knoten, mit den eigenen Adressen des Bereichs ab null. Die Wurzel dieses Baums ist der Knoten selbst, mit dem Namen und Typ, die er im Baum der Quelldatei hat, auch ein Knoten, den seine Bytes allein nicht erkennen lassen: eine Region des Deskriptors, ein Bereich, den die Insyde Flash Device Map benennt (etwa **SMBIOS Update**), eine Struktur, auf die der FIT verweist, eine NVAR-Variable, ein NVRAM-Speicher. Eine Ausnahme: Eine Struktur, auf die der FIT innerhalb einer Raw-Datei verweist, erscheint im Fragment dieser Datei nicht, da der FIT selbst außerhalb davon liegt.

Hier ist es nützlich, eine komprimierte Sektion entpackt zu öffnen. Im Bereich der Quelle hat ein Knoten innerhalb einer komprimierten Sektion keine eigenen Bytes in der Datei; der Dump markiert deshalb die ganze komprimierte Sektion. In einem entpackten Fragment hat jeder Knoten eigene Bytes: Wird ein Knoten ausgewählt, markiert der Dump genau diese Bytes, und **Zone auswählen**, **Zone öffnen** und **Zone sichern unter…** wirken auf sie.

## Lesezeichen zwischen Quelle und Fragmenten

[[topic:bookmarks|Lesezeichen]] sind eine Liste je Arbeitsbereich, die sich die Bereiche und jeder Fragment-Bereich teilen. Ein Bereich zählt ab seinem eigenen ersten Byte, während die Liste die Adressen der Datei führt; eine Marke ist damit ein Byte unter zwei Adressen: `0x1F400` im Dump ist `0x400` in einem bei `0x1F000` entnommenen Teil. Eine Zeile an der einen Stelle zu markieren markiert sie an der anderen, und bei einem Teil, der aus einem Teil geöffnet wurde, addieren sich die Versätze.

- Eine im Bereich gesetzte Marke erscheint sogleich im Bereich der Quelle, unter der Adresse, die das Byte in der Datei hat; eine im Dump gesetzte erscheint in jedem Bereich, dessen Teil jene Zeile abdeckt.
- Eine Marke auf den Zeilen vor dem ersten Byte des Teils liegt nicht im Teil und wird dort nicht gezeichnet. Die Liste behält sie in jedem Fall.
- Im Bereich nennt der Kurzhinweis einer Marke zusätzlich die Adresse, die sie in der Datei hat — die Adresse, unter der sie außerhalb des Bereichs zu finden ist.

**Ein entpackter Teil hat überhaupt keine Lesezeichen.** Seine Bytes sind nicht die Bytes der Datei, also ist keine Adresse darin eine Adresse in der Datei, und eine Marke an der einen Stelle bedeutete an der anderen nichts. Der Bereich zeichnet keine und nimmt keine an, und **Gehe zu** nennt den Grund, statt eine leere Liste zu zeigen. Dasselbe gilt für alles, was aus einem entpackten Teil geöffnet wurde.


Siehe auch: [[topic:saving|Sichern]], [[topic:bench-safety|Einschränkungen beim Bearbeiten eines Images]].
