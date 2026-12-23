@source-sha 9e7d7cbe994b2501623cc52a31e7bd89fac0ab57249ef59be38c5a3a8154bf73
# Codeanalysen und der Analyseserver

> Eine Codeanalyse ist das, was Ghidra in einem PEI- oder DXE-Modul oder in der Firmware eines Embedded Controllers (EC) gefunden hat: seine Funktionen, Befehle und den dekompilierten C-Code sowie die Namen, die eine Durchsicht ihnen gegeben hat. Die Analysen liegen auf einem Analyseserver, mit dem sich jeder PC eines Netzwerks verbinden kann.

@covers settings.code-analysis
@covers settings.code-analysis.server
@covers toolbar.server
@covers settings.code-analysis.readiness
@covers panel.uefi.module-origin
@covers panel.uefi.module-summary
@covers panel.uefi.open-with-code

Eine Analyse entsteht auf einem Analyseserver mit dem dort installierten Ghidra; ByteRipper selbst analysiert keine Module. Es liest das gespeicherte Ergebnis: Ein Modul des UEFI-Baums, zu dem eine Analyse vorliegt, hat ein Code-Symbol. Das Symbol steht hinter dem Namen der Datei des Moduls, ob sie zugeklappt oder aufgeklappt ist, und auch der Abschnitt mit dem Image des Moduls hat es. Eine Zeile, die die Dateien weiterer Module enthält, etwa ein Volume oder ein komprimierter Abschnitt, hat kein Symbol, ob zugeklappt oder aufgeklappt: Der Kreis steht nur an den Zeilen des Moduls selbst. Eine Analyse ist den Bytes des Moduls zugeordnet, nicht dem Dump; dasselbe Modul in einem anderen Dump hat daher dasselbe Symbol.

Das Symbol ist ein Kreis, der den Stand der Analyse des Moduls anzeigt. Ein leerer Kreis steht für die automatische Analyse von Ghidra allein: Das Modul wurde noch nicht analysiert. Auch eine veröffentlichte Analyse, die nur automatisch Eingetragenes enthält – Verknüpfungen mit dem Register der Bibliotheksfunktionen und die Signaturen des UEFI-Durchlaufs –, zeigt einen leeren Kreis: Keine Funktion ist vollständig analysiert, und das Modul hat weder eine Beschreibung noch eine Herkunft. Ein halb gefüllter Kreis steht für eine nicht abgeschlossene Analyse: Eine Funktion ist nicht vollständig analysiert, das Modul hat keine Beschreibung, oder die Analyse hat noch nicht erfasst, was das Modul installiert, sucht und erwartet. Ein gefüllter Kreis steht für eine abgeschlossene Analyse: Jede Funktion ist vollständig analysiert, mit dem Register der Bibliotheksfunktionen verknüpft oder hat keinen Rumpf, das Modul ist beschrieben, und seine PPIs oder Protokolle sind erfasst. Eine Analyse, die veröffentlicht wurde, bevor der Analysestand der Funktionen gezählt wurde, zeigt bis zur nächsten Veröffentlichung einen halb gefüllten Kreis. Eine Zeile, hinter der mehrere analysierte Module stehen, zeigt das Symbol des am wenigsten analysierten.

Hinter dem Kreis steht bei einem analysierten Modul ein kurzes Wort in einem farbigen Rahmen: von wem der Code des Moduls stammt, wie die Analyse es festgestellt hat. **EDK2** ist Code, der mit EDK2, dem offenen Referenzcode, übereinstimmt; **EDK2\*** ist ein EDK2-Modul mit Änderungen des Firmware-Herstellers; **AMD** ist AGESA, der Plattformcode von AMD; **Intel** ist FSP oder der Referenzcode von Intel; der Name eines Herstellers, etwa **Insyde** oder **Lenovo**, steht für dessen eigenen Code. Ein durchgezogener Rahmen auf hellem Grund bedeutet, dass die Herkunft festgestellt ist: Der Code wurde mit dem Quellcode verglichen, oder die Herkunft ist in den eigenen Bytes des Moduls genannt. Ein gestrichelter Rahmen mit blasserem Text bedeutet, dass sie aus Zeichenketten, Schnittstellen oder eingebundenen Bibliotheken erschlossen wurde. Konnte die Analyse die Herkunft nicht bestimmen oder hat sie sie noch nicht angegeben, steht kein Wort. Das Wort steht nur an der Datei des Moduls, ob zugeklappt oder aufgeklappt, nicht am Abschnitt mit seinem Image. Der Code-Bereich zeigt den Kreis und das Wort vor dem Namen des Moduls in seiner Titelzeile.

Hat die Analyse eine Beschreibung des Moduls geschrieben, folgt auf das Wort ein drittes Zeichen: **(i)**. Ein Klick darauf zeigt die Kurzbeschreibung aus der Beschreibung, den Absatz, der in wenigen Sätzen beschreibt, was das Modul ist und wozu es dient. So lässt sich das Modul verstehen, ohne es aufzuklappen oder seinen Code zu öffnen.

## EC-Firmware

Auch die Firmware eines ITE-Embedded-Controllers mit NDS32-Kern, etwa `ITE8380-EC-V0.00`, ist ein Modul. Ihre Zeile im UEFI-Baum hat das Code-Symbol wie ein PE32- oder TE-Image. Als Modul gilt das Abbild selbst bis zum Ende seines Codes, nicht der gesamte Block: Die gelöschten Bytes dahinter und die Laufzeitdaten des Controllers gehören nicht dazu. Ein Byte des Abbilds überschreibt der Controller in seinem eigenen Flash-Speicher; für die Identität des Moduls wird es nicht berücksichtigt. Eine Kopie der Firmware in einem BIOS-Update und eine Auslesung des Controller-Chips haben deshalb dasselbe Symbol.

## Ein Modul mit seiner Analyse öffnen

**Mit Code öffnen** öffnet ein Modul, zu dessen Bytes eine Analyse gespeichert ist, in einem [[topic:fragments|Fragment-Bereich]]. Der Bereich trägt den Namen des Moduls und das Format des Abbilds, etwa `SecCore ▸ PE32` oder `S3RestoreAcpiPei ▸ TE`; der Bereich einer EC-Firmware trägt den Modulnamen aus der Analyse, gefolgt von `EC`. Der Befehl steht im Menü des Abbilds – der TE- oder PE32-Section des Moduls oder des EC-Abbilds –, und ein Doppelklick auf diese Zeile öffnet den Bereich ebenfalls. Auch die Datei des Moduls trägt das Symbol; ihr Hinweis verweist auf das Abbild. Für ein solches Abbild gibt es keinen Befehl zum Öffnen des Inhalts; das Speichern des Inhalts extrahiert das Modul weiterhin. **Mit Code öffnen** steht außerdem unter der Kurzbeschreibung, die **(i)** anzeigt, und unter der Liste im **(i)** eines EC-Abbilds, sofern zu dem Abbild eine Analyse gespeichert ist.

Der Bereich zeigt die Bytes des Moduls; Kopfzeile und Reiter im Dock tragen die Plakette **Code**. Die Bytes sind eine Momentaufnahme des Moduls zum Zeitpunkt der Analyse: Änderungen im Bereich gelangen nicht in den Dump, **In der Quelle aktualisieren** lehnt sie ab. Um das Modul zu ändern, bearbeitet man den Dump und lässt das Modul erneut analysieren. In einen anderen Tab oder ein anderes Fenster verschoben, bleibt der Bereich ein Code-Bereich. Auf einen Bereich eines Tabs gelegt, wird er dessen erster Bereich; eine Datei daneben ohne ungesicherte Änderungen wird geschlossen. Mit dem Arbeitsbereich wird der Bereich wieder geöffnet. Lässt sich die Analyse nicht lesen, öffnet sich der Bereich mit den Bytes des Moduls, aber ohne die Plakette **Code**, und die Warnung nach dem Start nennt ihn; der Bereich bleibt gespeichert, und beim nächsten Start wird es erneut versucht.

## Wo die Analysen liegen

Die Analysen entstehen und liegen auf einem Analyseserver: `byteripper-server`, einem Programm auf einem Rechner im Netzwerk. Alle PCs, die mit demselben Server verbunden sind, lesen dieselben Analysen; ein einmal durchgesehenes Modul steht damit allen zur Verfügung. Die Adresse des Servers und das Token dieses PCs werden unter **Einstellungen ▸ Codeanalyse** eingegeben, wie unten beschrieben.

- **Mit Token** — ByteRipper verbindet sich mit dem Server und zeigt dessen Analysen.
- **Ohne Token** — gezeigt werden nur die bereits vom Server gelesenen und auf diesen PC kopierten Analysen. Ein PC, der noch nie mit einem Server verbunden war, hat keine.

## Analysestand und Neu-Kennzeichnung

Zwei Optionen am Ende von **Einstellungen ▸ Codeanalyse** legen fest, wie Analysen auf dem Bildschirm gekennzeichnet werden. An den Analysen selbst ändern sie nichts; sie wirken sofort, auch in bereits geöffneten Bereichen.

- **Analysestand der Module anzeigen** — eingeschaltet zeigt der UEFI-Baum den oben beschriebenen Kreis. Ausgeschaltet erscheint der Kreis nirgends, weder im Baum noch in der Titelzeile des Code-Bereichs. Die Datei des Moduls hat dann kein Code-Zeichen; der Abschnitt mit dem Image des Moduls hat ein einfaches Code-Zeichen, das für jeden Analysestand gleich ist. Das Herkunftswort und **(i)** bleiben erhalten.
- **Änderungen einer neuen Revision als „Neu“ kennzeichnen** — eingeschaltet kennzeichnet der Code-Bereich die Funktionen und die Beschreibung, die eine neuere Revision geändert hat (siehe [[topic:code-panel|Code-Bereich]]). Ausgeschaltet wird nichts gekennzeichnet, und über dem Code erscheint keine Erläuterung einer Änderung: Jede Änderung gilt als gelesen, sobald sie angezeigt wird, und bereits gesetzte Kennzeichnungen werden entfernt. Nach dem Wiedereinschalten werden nur Änderungen gekennzeichnet, die danach eintreffen; Revisionen, die bei ausgeschalteter Option eingetroffen sind, werden nicht nachträglich gekennzeichnet.

## Verbindung mit einem Server

Der Server wird einmal eingerichtet, in einem Terminal des Rechners, auf dem er läuft:

1. `byteripper-server token add --name admin --rights admin` erzeugt das Admin-Token des Servers und gibt es einmal aus. Der Server speichert nur dessen Hash und startet ohne ein solches Token nicht.
2. `byteripper-server token add --name <pc-name> --preset app` erzeugt das Token eines PCs: Jeder PC und jedes Skript, das den Server liest, hat ein eigenes Token. Das Geheimnis wird einmal ausgegeben und nirgends aufbewahrt.
3. `byteripper-server --listen 127.0.0.1:8765 --listen 100.64.0.7:8765` startet den Server unter den angegebenen Adressen: der Loopback-Adresse für Programme auf dem Server selbst und der Adresse im privaten Netzwerk für die übrigen Rechner.

Jede Adresse, auf der der Server lauscht, verlangt ein Token, die Loopback-Adresse eingeschlossen. Üblich ist die Adresse des Servers in einem privaten Netzwerk wie Tailscale, das die Verbindung zudem verschlüsselt.

Auf jedem PC unter **Einstellungen ▸ Codeanalyse**:

1. Die Adresse in der Form `http://host:port` und das für diesen PC erstellte Token eingeben.
2. Auf **Verbinden** klicken.

Solange ein Token gespeichert ist, steht anstelle des Tokenfelds **Auf diesem PC gespeichert**. **Token entfernen …** löscht das Token und trennt die Verbindung zum Server; die Adresse und die bereits auf diesen PC kopierten Analysen bleiben erhalten. Um ein Token zu ersetzen, wird es entfernt und das neue eingegeben.

Die Zeile unter den Feldern zeigt, ob der Server erreichbar ist. Weist der Server das Token zurück, meldet die Zeile genau das und nicht, der Server sei nicht erreichbar; dabei nennt sie die Rechte, die dem Token fehlen. Das Token wird auf diesem PC vom Betriebssystem verschlüsselt gespeichert, ist nur für den angemeldeten Benutzer lesbar und wird nicht wieder angezeigt. Bietet das System keine Verschlüsselung, lässt sich kein Token speichern; der Reiter weist darauf hin. Ist der Server nicht erreichbar, meldet die Zeile dies, und die Verbindung wird selbsttätig erneut aufgebaut.

## Der Zustand des Servers in der Symbolleiste

Solange ein Server verbunden ist, zeigt die Symbolleiste nach **?** den Zustand des Servers. Der Server sendet alle 5 Sekunden ein kurzes Signal, und die App überwacht dessen Eingang. Eine graue Wolke bedeutet, dass das Signal eintrifft. Eine bernsteinfarbene Wolke mit Ausrufezeichen in kräftigen Linien bedeutet, dass sich das Signal um etwa 8 Sekunden verspätet; ein Fehler liegt noch nicht vor. Eine rote Wolke mit Kreuz bedeutet, dass die Verbindung verloren ist: etwa 20 Sekunden kein Signal, kein Netzwerk auf diesem PC oder ein Server, der nicht antwortet oder das Token dieses PCs ablehnt; den Grund nennt der Hinweis unter dem Mauszeiger. Während der Verbindungsaufnahme pulsiert die Wolke. Ein Server einer früheren Version sendet kein Signal: Solange er antwortet, bleibt die Wolke bernsteinfarben, und vom Verbindungsverlust erfährt die App erst beim Fehlschlagen einer Anfrage, was bis zu einer Minute dauern kann. Ohne Token erscheint kein Symbol. Ein Klick auf die Wolke öffnet **Einstellungen ▸ Codeanalyse**, wo Server und Token festgelegt werden.
