@source-sha 8c7d234b721f7759d82e56629b1d00eb85575cc2ff8034cf732563cf6b844cf3
# Wofür ByteRipper da ist

> Ein Hex-Editor für Firmware-Images, aufgebaut um den Vergleich zweier Dumps an gleichen Adressen.

ByteRipper öffnet eine oder zwei Binärdateien, zeigt jedes ihrer Bytes und lässt jedes davon bearbeiten. Sind zwei Dateien geöffnet, vergleicht das Programm sie **Byte für Byte an derselben Adresse** und kennzeichnet jede Adresse, an der sie voneinander abweichen.

Die Dateien, für die das Programm gedacht ist, sind Firmware-Dumps: der Inhalt eines BIOS-Bausteins, eines Embedded Controllers oder einer ME-Region, mit einem Programmiergerät von einer Platine gelesen oder als Datei bezogen.

## Was das Programm leistet

- Es vergleicht zwei Images und zeigt alle Adressen, an denen sie sich unterscheiden.
- Es nennt den Anteil des Images, der abweicht, und bewegt die Einfügemarke zwischen den abweichenden Stellen.
- Es bearbeitet einzelne Bytes und schreibt das Ergebnis in eine Datei.
- Es decodiert den Aufbau eines Firmware-Images — Regionen, Volumes, Intel-ME-Partitionen — und meldet, was darin enthalten ist und ob die Strukturen in sich stimmig sind.
- Es entnimmt einen Teil eines Images — eine Region, ein Modul, eine entpackte Sektion — als eigenes Dokument und schreibt ihn zurück.

## Was das Programm nicht leistet

ByteRipper vergleicht ausschließlich über absolute Adressen. Es sucht dieselbe Bytefolge nicht an einer anderen Adresse und verschiebt die Dateien nicht gegeneinander, um die Zahl der gemeldeten Unterschiede zu verringern.

Das ist Absicht. Ein Flash-Dump hat eine feste Aufteilung, in der eine Adresse eine Position auf dem Baustein ist: Ein verschobenes Byte steht an der falschen Adresse, und ein gleiches Byte in der Nähe ändert daran nichts. Ein Vergleich, der zwei Dumps gegeneinander ausrichtet, verbärge genau die Abweichungen, um derentwillen verglichen wird.

! ByteRipper arbeitet nicht mit einem Programmiergerät und schreibt nichts in Hardware. Das Programm bearbeitet Dateien. Das Lesen eines Bausteins und das Schreiben in ihn übernimmt das Programmiergerät.

## Was der Startbildschirm zeigt

In einem Fenster ohne geöffnete Datei zeigt der Startbildschirm unter der Version den ersten Absatz der Notizen des zuletzt veröffentlichten Releases: des laufenden Builds oder eines neueren Releases, wenn eines veröffentlicht wurde. Links neben den Release-Notizen steht die Liste der zuletzt geöffneten Dateien — [[edition:die Dateien, die zuvor geöffnet wurden und auf die dieser Browser noch einen Verweis hält, in den Browsern, die einen solchen halten können||dieselbe wie unter **Ablage ▸ Benutzte Dokumente**]]; ein Klick auf eine Zeile öffnet die Datei. Hat das Fenster Lesezeichen, nehmen sie diesen Platz ein. Die vollständigen Notizen stehen auf der Seite des Releases auf github.com.

[[edition:Die Schaltfläche **Für Windows und macOS herunterladen** unter der Versionsnummer öffnet in einem neuen Tab die Website von ByteRipper, auf der das Programm zur Installation auf dem Computer bereitsteht.||]]

## Neue Versionen

[[edition:Von ihrer Website geladen, ist die Anwendung immer die neueste Version; angeboten wird daher nichts. Eine auf der Festplatte abgelegte und als Datei geöffnete Kopie fragt beim Start und danach einmal täglich, solange sie geöffnet ist, bei github.com nach, ob eine neuere Version veröffentlicht wurde.||Beim Start, sobald die Arbeitssitzung wiederhergestellt ist, und danach einmal täglich, solange ByteRipper läuft, fragt es bei github.com nach, ob eine neuere Version veröffentlicht wurde.]] Ist das der Fall, nennt ein Dialog sie, sobald [[edition:der Tab dieser Kopie||ein Fenster von ByteRipper]] im Vordergrund und kein anderer Dialog geöffnet ist, zusammen mit der laufenden Version und dem ersten Absatz ihrer Release-Notizen — demselben Absatz, den der Startbildschirm zeigt. [[edition:**Seite öffnen** öffnet den Release auf github.com, wo der Download liegt.||In einer installierten Kopie lädt **Installieren und neu starten** die neue Version herunter, fragt nach ungesicherten Änderungen und installiert sie; jede andere Kopie bietet stattdessen **Seite öffnen** an, das den Release auf github.com öffnet, wo der Download liegt.]] **Später erinnern** schließt den Dialog; die Version wird bei der nächsten Prüfung erneut angeboten, also am nächsten Tag oder beim nächsten Start. Mit **Diese Version überspringen** wird sie nicht mehr angeboten; die nächste Version erscheint wieder wie gewohnt. Ohne Internetverbindung erscheint nichts.

[[edition:In einer auf der Festplatte abgelegten Kopie fragt **Nach Updates suchen…** am Ende des Blocks **Hilfe** im Menü der Symbolleiste||**Nach Updates suchen…** am Ende des Menüs **Hilfe** fragt]] sofort nach und antwortet immer: Der Befehl bietet eine neuere Version an, auch eine zuvor übersprungene, meldet, dass die laufende Version die neueste ist, oder nennt den Grund, aus dem die Prüfung fehlgeschlagen ist.

## Zu diesem Handbuch

Das **?** in der Symbolleiste öffnet dieselbe kurze Liste wie der Block **Hilfe** in seinem Menü: diese Seite, den ersten Vergleich, die Einschränkungen beim Bearbeiten und die Glossare. **F1** und **[[key:help]]** öffnen das Handbuch von überall im Programm — auch ohne offene Datei und gleich, was die Tastatur hält.

[[edition:Jede Seite dieser Hilfe hat eine eigene Adresse. Solange eine Seite geöffnet ist, nennt die Adressleiste des Browsers sie — bei dieser Seite endet die Adresse auf `#help/overview` —, und die Schaltfläche mit der Kette oben im Bereich, **Link zu dieser Seite kopieren**, legt diese Adresse in die Zwischenablage. Wer den Link öffnet, sieht die Anwendung auf derselben Seite; die Dumps gehören nicht zum Link und werden wie gewohnt geöffnet.||]]

## Wie es weitergeht

- [[topic:first-comparison|Ihr erster Vergleich]] — der Vergleich zweier Dateien, Schritt für Schritt.
- [[topic:hex-view|Die Hex-Ansicht lesen]] und [[topic:colors|Was die Farben bedeuten]].
- [[topic:tools-overview|Die Werkzeugbereiche]] — den Aufbau eines Images decodieren und nicht nur seine Unterschiede.
- [[topic:bench-safety|Einschränkungen beim Bearbeiten eines Images]] — die Eigenschaften eines Firmware-Images, die zulässige Änderungen begrenzen.
