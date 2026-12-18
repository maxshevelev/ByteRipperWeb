@source-sha a60ce83ca14c0b345026146a74c74ba3038269375a66dd4e35064b614cf9ff0b
# Codeanalysen und der Analyseserver

> Eine Codeanalyse ist das, was Ghidra in einem PEI- oder DXE-Modul oder in der Firmware eines Embedded Controllers (EC) gefunden hat: seine Funktionen, Befehle und den dekompilierten C-Code sowie die Namen, die eine Durchsicht ihnen gegeben hat. Die Analysen liegen auf einem Analyseserver, mit dem sich jeder PC eines Netzwerks verbinden kann.

@covers settings.code-analysis
@covers settings.code-analysis.server
@covers toolbar.server

Eine Analyse erstellt der Ghidra-Skill außerhalb von ByteRipper; gespeichert wird sie auf dem Server.

## Wo die Analysen liegen

Die Analysen liegen auf einem Analyseserver, dem Programm `byteripper-server` auf einem Rechner im Netzwerk. Der Server wird unter **Einstellungen ▸ Codeanalyse** verbunden, wie unten beschrieben; ist kein Server verbunden, gibt es keine Analysen zu lesen. **Trennen** auf demselben Reiter beendet die Verbindung: Die Adresse bleibt im Feld und das Token gespeichert, sodass **Verbinden** sie wiederherstellt.

## Verbindung mit einem Server

Der Server wird einmal eingerichtet, in einem Terminal des Rechners, auf dem er läuft:

1. `byteripper-server token add --name admin --rights admin` erzeugt das Admin-Token des Servers und gibt es einmal aus. Der Server speichert nur dessen Hash und startet ohne ein solches Token nicht.
2. `byteripper-server token add --name <pc-name> --preset app` erzeugt das Token eines PCs: Jeder PC und jedes Skript, das den Server liest, hat ein eigenes Token. Das Geheimnis wird einmal ausgegeben und nirgends aufbewahrt.
3. `byteripper-server --listen 127.0.0.1:8765 --listen 100.64.0.7:8765` startet den Server unter den angegebenen Adressen: der Loopback-Adresse für Programme auf dem Server selbst und der Adresse im privaten Netzwerk für die übrigen Rechner.

Jede Adresse, auf der der Server lauscht, verlangt ein Token, die Loopback-Adresse eingeschlossen. Üblich ist die Adresse des Servers in einem privaten Netzwerk wie Tailscale, das die Verbindung zudem verschlüsselt.

Auf jedem PC unter **Einstellungen ▸ Codeanalyse**:

1. Die Adresse in der Form `http://host:port` und das Token eingeben, das der Server für diesen PC ausgegeben hat.
2. Auf **Verbinden** klicken.

Die Zeile unter den Feldern zeigt, ob der Server erreichbar ist. Weist der Server das Token zurück oder ist auf diesem PC kein Token gespeichert, meldet die Zeile genau das und nicht, der Server sei nicht erreichbar; bei einer Zurückweisung nennt sie die Rechte, die dem Token fehlen. Das Token wird auf diesem PC vom Betriebssystem verschlüsselt gespeichert, ist nur für den angemeldeten Benutzer lesbar und wird nicht wieder angezeigt. Bietet das System keine Verschlüsselung, lässt sich kein Token speichern; der Reiter weist darauf hin. Bleibt das Tokenfeld leer, wird das bereits gespeicherte Token verwendet. Ist der Server nicht erreichbar, meldet die Zeile dies, und die Verbindung wird selbsttätig erneut aufgebaut.

## Der Zustand des Servers in der Symbolleiste

Solange ein Server verbunden ist, zeigt die Symbolleiste nach **?** den Zustand des Servers. Der Server sendet alle 5 Sekunden ein kurzes Signal, und die App überwacht dessen Eingang. Eine graue Wolke bedeutet, dass das Signal eintrifft. Eine bernsteinfarbene Wolke mit Ausrufezeichen in kräftigen Linien bedeutet, dass sich das Signal um etwa 8 Sekunden verspätet; ein Fehler liegt noch nicht vor. Eine rote Wolke mit Kreuz bedeutet, dass die Verbindung verloren ist: etwa 20 Sekunden kein Signal, kein Netzwerk auf diesem PC oder ein Server, der nicht antwortet oder das Token dieses PCs ablehnt; den Grund nennt der Hinweis unter dem Mauszeiger. Während der Verbindungsaufnahme pulsiert die Wolke. Ein Server einer früheren Version sendet kein Signal: Solange er antwortet, bleibt die Wolke bernsteinfarben, und vom Verbindungsverlust erfährt die App erst beim Fehlschlagen einer Anfrage, was bis zu einer Minute dauern kann. Ist kein Server verbunden, erscheint kein Symbol. Ein Klick auf die Wolke öffnet **Einstellungen ▸ Codeanalyse**, wo Server und Token festgelegt werden.
