@source-sha 1c58be6a855fa17fc850e98a6542dae2a553cf944dcb27555d4bab4199d762e7
# Nutzungsstatistik

> ByteRipper sendet seinem Autor eine anonyme Statistik darüber, welche Funktionen des Programms verwendet werden. Daten aus Ihren Dateien sind nie Teil davon, und das Senden lässt sich abschalten.

@covers settings.general.usage-statistics

[[edition:Ab dem ersten Aufruf der Seite||Nach der Installation]] ist die Statistik eingeschaltet. **Einstellungen ▸ Allgemein ▸ Anonyme Nutzungsstatistik senden** schaltet sie jederzeit ab: Ab dann wird nichts mehr gesendet, und die anonyme Nummer, an der die Berichte [[edition:dieses Browsers||dieser Installation]] zu unterscheiden waren, wird gelöscht.

## Was gesendet wird

- Die aufgerufenen Menübefehle und ob sie über das Menü oder per Tastenkombination kamen. Ein innerhalb von zwei Sekunden wiederholter Befehl, etwa **[[key:findNext]]** durch die Treffer, zählt einmal.
- Dass eine Datei geöffnet wurde, ihre Größenklasse (bis 1, 4, 8, 16 oder 32 MB oder größer) und ob zwei Dateien verglichen werden.
- Welches Werkzeug gewählt wird.
- Dass eine Suche gestartet wurde, und ihre Art: Bytes oder intelligente Suche.
- Die Version von ByteRipper, [[edition:des Browsers||der Laufzeitumgebung des Programms]] und des Betriebssystems, die Sprache der Oberfläche und das Land, abgeleitet aus der Netzwerkadresse; die Adresse selbst wird nicht gespeichert.
- Tritt in ByteRipper ein Fehler auf, seine Meldung und die Stelle im Programm, an der er entstand; die Namen der geöffneten Dateien werden daraus entfernt.

## Was nie gesendet wird

Datei- und Ordnernamen, Dateiinhalte, Adressen, Suchtexte, Notizen, Lesezeichennamen, alles, was in ein Feld eingegeben wird, und alles, was ein Agent liest oder schreibt. Die Berichte enthalten keinen Namen, keine E-Mail-Adresse und kein Konto: [[edition:Der Browser||Die Installation]] wird nur durch eine Zufallsnummer unterschieden.
