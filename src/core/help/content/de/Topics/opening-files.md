@source-sha c98857969b6d96c10b2bbc7f41642996fc5bcc14da557ae23246d5c2c9d9f231
# Dateien öffnen: ein Bereich oder zwei

> Der Arbeitsbereich hält zwei Dateibereiche. Eine Datei ist ein Editor; eine zweite bringt den Vergleich dazu. Bearbeiten lässt sich in beiden.

Der Arbeitsbereich hält zwei Dateibereiche. Wie viele davon eine Datei halten, entscheidet, was geschieht:

- **Eine Datei offen** — Einzeldateimodus. Der Arbeitsbereich ist ein Hex-Editor für diese Datei; Bearbeiten, Suchen und die Werkzeugbereiche arbeiten wie gewohnt.
- **Zwei Dateien offen** — Vergleichsmodus. Die beiden Dumps stehen nebeneinander (oder übereinander, siehe **Darstellung ▸ Bereiche nebeneinander**), und jedes abweichende Byte ist eingefärbt.

Der zweite Bereich ist freiwillig. Nichts außer dem Vergleich selbst braucht eine zweite Datei.

## Wege, einen Dump zu öffnen

- **Die Öffnen-Taste** auf dem leeren Bildschirm, oder **Ablage ▸ Öffnen…** [[edition:im Menü der Symbolleiste||im Menü]]. Die Datei ersetzt den **aktiven** Bereich; einen zweiten Bereich legt der Befehl nicht von selbst an. Nur wenn beide Bereiche leer sind, füllen die ersten beiden gewählten Dateien sie. Was darüber hinaus gewählt ist, wird nicht geöffnet.
- **Ziehen und Ablegen.** Ziehen Sie eine Datei auf den Arbeitsbereich; die Bänder zeigen, wo sie abgelegt werden kann — diesen Bereich ersetzen, am Anfang oder am Ende anfügen oder zum Vergleich öffnen. Solange sich die Datei über dem Arbeitsbereich befindet, sind alle Bänder halbtransparent sichtbar; das Band unter dem Zeiger ist hervorgehoben, und dort wird die Datei beim Loslassen abgelegt. Zwei Dateien auf einmal: die zweite öffnet im anderen Bereich, sofern dieser frei ist.
- **Ablage ▸ Vergleichen mit…** öffnet die Datei im anderen Bereich: im freien, sonst im nicht aktiven. So kommt die zweite Datei für den Vergleich hinzu. Der Befehl ist verfügbar, solange eine Datei offen ist.
[[edition:||- **Aus dem Explorer** — Dateien, die auf die Verknüpfung des Programms gezogen oder im Explorer mit **Öffnen mit** geöffnet werden. Eine Datei öffnet sich in einem neuen Fenster; ist sie bereits geöffnet, wird stattdessen ihr Fenster nach vorn geholt. Zwei Dateien öffnen sich in einem neuen Fenster nebeneinander, zum Vergleich. Von drei oder mehr Dateien werden die ersten zwei verglichen, die übrigen werden nicht geöffnet.]]
- **Ablage ▸ Neue Datei** legt eine leere, unbenannte Datei an — ein Ort, um Bytes hineinzusetzen.

## Wie lange [[edition:der Tab||das Fenster]] die Datei hält

[[edition:Es wird nichts hochgeladen: eine geöffnete Datei wird in diesem Browser-Tab gelesen, und ihre Bytes bleiben auf diesem Rechner. Dafür hält der Tab einen *Verweis* auf die Datei, und der lebt nur, solange die Seite offen ist. Zwei Dinge ergeben sich daraus:||Das Fenster hält die offenen Dateien — nur, solange es offen ist. Schließen Sie es, oder starten Sie die Anwendung neu, und es beginnt wieder beim leeren Bildschirm. **Ablage ▸ Benutzte Dokumente** hält die zuletzt geöffneten zehn Dateien, die jüngsten zuerst, und eine Auswahl aus der Liste öffnet die Datei erneut.]]

[[edition:- **Beim Neuladen sind alle Dateien weg.** Den Tab schließen, neu laden oder morgen wiederkommen — alles beginnt beim leeren Bildschirm, und die Dumps müssen erneut geöffnet werden.||]]
[[edition:- **Die Erlaubnis wird einmal je Datei und Seite erfragt.** Solange die Seite offen ist, fragt der Browser nach dieser Datei nicht noch einmal. In einem Chromium-Browser kann ein Zurückschreiben ein zweites Mal nachfragen — das ist die Frage des Browsers, nicht die des Programms.||]]

[[edition:! Halten Sie Ihre Dumps in einem Ordner, den Sie wiederfinden. Eine Webseite weiß nicht, wo eine Datei liegt, das Programm kann also keine Datei von gestern von selbst wieder öffnen.||! Die Liste hält zehn Dateien, die jüngsten zuerst: ein Dump steht darin, solange er zu den zuletzt zehn geöffneten gehört und seine Datei weder verschoben noch gelöscht wurde.]]

## Eine Aufgabe je [[edition:Browser-Tab||Tab]]

[[edition:Es gibt keine Tabs im Programm und kein zweites Fenster: **ein Arbeitsbereich ist ein Browser-Tab**. So hält man mehrere Platinen auf einem Bildschirm auseinander — öffnen Sie das Programm in einem weiteren Tab, und es hat eigene Bereiche, eigene Lesezeichen und ein eigenes Widerrufen: BIOS-Dumps im einen Tab verglichen, EC-Dumps im nächsten.||Im Programm gibt es Tabs und Fenster: **Ablage ▸ Neuer Tab** ([[key:newTab]]) oder **+** in der Tableiste oben im Fenster öffnet einen leeren Tab hinter dem letzten, **Ablage ▸ Neues Fenster** ([[key:newWindow]]) ein weiteres Fenster, etwas nach rechts unten versetzt gegenüber dem vorderen; ein Fenster, das unter die Taskleiste oder über den Bildschirmrand hinaus reichen würde, beginnt wieder am oberen bzw. linken Rand. So hält man mehrere Platinen auf einem Bildschirm auseinander — jeder Tab hat eigene Bereiche, eigene Lesezeichen und ein eigenes Widerrufen: BIOS-Dumps im einen Tab verglichen, EC-Dumps im nächsten. Zu einem Tab wechselt man per Klick in der Tableiste oder mit [[key:nextTab]] und [[key:previousTab]]. Die Reihenfolge ändert man, indem man einen Tab entlang der Leiste zieht. Auf die Tableiste eines anderen Fensters gezogen, wechselt der Tab in dieses Fenster; abseits jeder Tableiste losgelassen, öffnet er sich in einem eigenen Fenster. **Fenster ▸ Tab in neues Fenster bewegen** stellt den aktuellen Tab in ein eigenes Fenster, **Fenster ▸ Alle Fenster zusammenführen** holt die Tabs aller Fenster in dieses; beide Befehle stehen auch im Kontextmenü eines Tabs. Wird die Anwendung gestartet, während sie schon läuft, entsteht keine zweite Instanz; stattdessen kommt das vordere Fenster nach vorn.]]

Jeder Bereichskopf nennt seine Datei und ob es ungesicherte Änderungen gibt; die Größe steht in der Statuszeile darunter. Das ✕ im Kopf schließt diesen Bereich und lässt den anderen offen.

[[edition:||Ist in einem Tab nichts mehr offen, schließt **Ablage ▸ Schließen** den Tab selbst, mit dem letzten Tab auch das Fenster. Das Kreuz auf einem Tab oder ein Klick mit der mittleren Maustaste schließt ihn, auch wenn er nicht leer ist; **Ablage ▸ Fenster schließen** ([[key:closeWindow]]) schließt das Fenster mit allen seinen Tabs. Ein Tab mit ungesicherten Änderungen fragt vor dem Schließen nach. **Ablage ▸ Beenden** schließt alle Fenster der Reihe nach, das vordere zuerst, und jeder Tab fragt nach seinen eigenen Änderungen; wer „Bleiben“ wählt, behält diesen Tab und alles dahinter offen.]]

[[edition:Ein Bereich wird an seinem Kopf in einen anderen Tab von ByteRipper bewegt, etwa in einen Tab in einem anderen Browserfenster. Auf der Mitte eines Bereichs dort losgelassen, wandert er dorthin; mit gedrückter Alt-Taste (Wahltaste am Mac) entsteht dort stattdessen eine Kopie, und auf dem oberen oder unteren Band wird er an jenen Bereich angefügt. Irgendwo auf einem leeren Tab losgelassen, wird er zum Bereich dieses Tabs. Im Vergleich bietet das Menü des Bereichskopfs **In neuem Tab öffnen** an: Der Bereich verlässt diesen Tab und wird in einem neuen Tab des Browsers weitergeführt, der die Lesezeichen dieses Tabs übernimmt.||Ein Bereich wird an seinem Kopf zwischen Fenstern bewegt. Auf der Mitte eines Bereichs in einem anderen Fenster losgelassen, wandert er dorthin; mit gedrückter Alt-Taste (Wahltaste am Mac) entsteht dort stattdessen eine Kopie, und auf dem oberen oder unteren Band wird er an jenen Bereich angefügt. Verweilt ein gezogener Bereich kurz über einem anderen Tab der Tableiste, kommt dieser Tab nach vorn, und der Bereich lässt sich auf dessen Seite ablegen; der Tab der Anmerkungen nimmt keinen Bereich auf. Irgendwo auf einem leeren Fenster losgelassen, wird er zum Bereich dieses Fensters. Solange ein Bereich gezogen wird, bietet ein Streifen über den Bereichen **In neuen Tab bewegen** an, mit gedrückter Alt-Taste **In neuen Tab duplizieren**; Dateien, die auf den Streifen gezogen werden, öffnen sich in einem neuen Tab. Im Vergleich bietet das Menü des Bereichskopfs **In neuem Tab öffnen** an. Der neue Tab öffnet sich hinter dem letzten und übernimmt dessen Lesezeichen.]]

## Wenn die Datei schon offen ist

[[edition:Hier wird nichts abgelehnt — ein Tab kann nicht wissen, ob die Datei woanders offen ist:||Eine Datei ist im Programm immer nur an einer Stelle geöffnet, über alle seine Fenster hinweg; innerhalb eines Fensters dürfen beide Bereiche sie halten:]]

- **Im anderen Bereich** — erlaubt, und nützlich: die beiden Bereiche sind zwei Dokumente über einer Datei, also lässt sich eines bearbeiten und der Vergleich zum anderen dabei mitlesen. Ihre eigenen Änderungen sieht man ohnehin, in Rot; und wenn Sie wirklich zwei Kopien nebeneinander brauchen, macht **Ablage ▸ Duplizieren** eine im anderen Bereich.
- **[[edition:In einem anderen Browser-Tab||In einem anderen Fenster]]** — [[edition:jener Tab ist ein eigener Arbeitsbereich, und dieser sieht ihn nicht. Die Datei öffnet sich auch hier, und die beiden wissen nichts voneinander: in der Datei steht, was zuletzt gesichert wurde.||das Programm fragt, was geschehen soll. **In ihrem Fenster zeigen** holt jenes Fenster nach vorn, mit dem Bereich der Datei als aktivem. **In dieses Fenster verschieben** holt den Bereich hierher. Eine Datei, die ein Agent öffnet, wird auf diese Weise nicht geprüft.]]
- **In genau diesem Bereich** — die Datei wird neu gelesen; so nimmt man einen Dump wieder auf, nachdem ein Programmer ihn überschrieben hat.

! Die Datei in einem Bereich mit ungesicherten Änderungen zu ersetzen, verlangt eine Bestätigung — ob die Datei per Drop oder über **Öffnen…** kommt. Verworfene Änderungen lassen sich nicht wiederherstellen.

Siehe auch: [[topic:saving|Sichern]], [[topic:join-duplicate|Zusammenfügen und Duplizieren]], [[topic:large-files|Große Dumps]].
