@source-sha 04eff9e1717e37a85cd22f2f1ea53ee871aaccdefbf500676c158bd43479fb7c
# ME Analyzer

> Welche Intel-Management-Engine-Firmware das Image enthält und aus welchen Strukturen sie besteht.

**Werkzeuge ▸ ME Analyzer** analysiert die [[term:me-region|ME-Region]] der Datei im zugehörigen Bereich und meldet das Ergebnis auf drei Registerkarten.

## Übersicht

Ein Bericht darüber, was die Firmware ist: Familie und Version, die [[term:sku|SKU]], Freigabestand und Typ, die [[term:svn|Sicherheitsnummern]], ob es eine vollständige Firmware oder ein Update ist, sowie die Meldungen, die die Analyse ausgelöst hat. Die einzelnen Zeilen sind unter [[topic:recipe-me-check|Den ME-Bericht lesen]] erläutert.

Die Zeilenbezeichnungen stehen in jeder Sprache der Oberfläche auf Englisch: Es sind die Bezeichnungen des Projekts, auf dem die Analyse beruht. Siehe [[topic:provenance|Woher dieses Wissen stammt]].

Die Registerkarte erscheint, sobald die Region gelesen ist. Manche Werte hängen von Datenbanken des Projekts ab, auf dem die Analyse beruht; sie werden geladen, während der Bereich geöffnet ist. Solange sie nicht geladen und berücksichtigt sind, steht bei diesen Werten **Loading…**, und die Zeile am unteren Rand des Bereichs nennt, was gerade geladen wird. Das betrifft den **File System State** einer Firmware mit EFS-Volume sowie die Zeile **Module checks** am Ende des Blocks **Messages**; auf der Registerkarte **Details** entspricht ihr die Zeile **Modulprüfung** in der Gruppe **Probleme**. Die Meldungen darüber sind endgültig. Lässt sich eine Datenbank nicht laden, bleiben die angezeigten Werte bestehen.

Die beiden Schaltflächen zum Kopieren in der Registerkartenzeile kopieren die Registerkarte als Text oder als Bild des Bereichs.

## Konfiguration

Die Registerkarte zeigt die Einstellungen aus den Konfigurationsdateien der Firmware so, wie Intel Flash Image Tool sie für die jeweilige Generation anordnet. Jede Datei bildet einen eigenen Block; seine Überschrift nennt den Namen der Datei und danach ihren Pfad und ihre Länge in Byte. Die Einstellungen tragen die Namen, die sie im Bereich von Flash Image Tool selbst haben; **auto** hinter einem Namen kennzeichnet eine Einstellung, die das Werkzeug selbst ausfüllt.

Ein Image kann jede Datei in zwei Kopien enthalten, und die Registerkarte stellt sie nebeneinander. **FITC** ist das, was beim Erstellen des Images geschrieben wurde: der Eintrag in der Partition der [[term:oem-config|OEM-Konfiguration]], bei CSME 11 bis 14 die Dateien 6 und 7 des Dateisystems (`intel.cfg` und `fitc.cfg`). **MFS** ist die Datei im [[term:mfs|Dateisystem]] der ME, also das, was die Plattform jetzt hält. In einer Region, in der die Engine noch nie gelaufen ist, gibt es keine Kopie im Dateisystem, und die Registerkarte hat nur eine Wertespalte. Weichen die Kopien voneinander ab, ist der Wert in der Spalte **MFS** fett gesetzt, denn er ist der gültige. Eine Abweichung allein ist kein Fehler: Die Plattform kann die Einstellung selbst geändert haben. Ein Strich bedeutet, dass die Kopie die Einstellung gar nicht enthält. Fehlt in einem Dump von CSME 11 bis 14 die Datei `fitc.cfg`, heißt die erste Spalte **Intel** und enthält die Standardwerte von Intel: Die vom OEM gewählten Einstellungen stehen dann nur in der Spalte **MFS**. Der Vermerk **verschlüsselt** in der Spalte **MFS** kennzeichnet eine Datei, die nur der PCH selbst lesen kann.

Die Schaltfläche **?** neben einer Einstellung zeigt deren Beschreibung aus Flash Image Tool mit dem Bezeichner, unter dem die Einstellung dort geführt wird. Legt das Werkzeug eine Einstellung nur bei einem bestimmten Wert einer anderen an, nennt dasselbe Fenster diese Bedingung; **vermutet** dahinter bedeutet, dass der Wert der Bedingung selbst nicht im Image steht und der Zweig aus den Dateien erschlossen wurde, die das Image enthält. Eine Einstellung, die das Werkzeug in diesem Image außer Kraft setzt, erscheint abgeschwächt: Ihr Wert ist vorhanden, gilt aber nicht.

Die Einstellungen werden für CSME 11 bis 16 und CSME 18 gelesen. Bei anderen Generationen und bei einem Image ohne Konfigurationsdatei zeigt die Registerkarte **Keine Konfiguration gelesen**.

## Details

Die decodierten Strukturen als Baum, in dem jeder Zeile tatsächliche Bytes der Region entsprechen: die [[term:fpt|Partitionstabelle]], die [[term:cpd|Code-Partitionen]] und ihre Module, die [[term:manifest|Manifeste]], das [[term:mfs|Dateisystem]] und seine Konfiguration, die [[term:oem-config|OEM-Konfiguration]] und die [[term:utok|Unlock-Token]].

Die Auswahl einer Zeile scrollt den Dump zu diesen Bytes und umrandet sie. Eine Datei des [[term:mfs|MFS]]- oder [[term:efs|EFS]]-Volumes liegt nicht an einem Stück: Ihre Zeile umrandet jeden Chunk der Datei, wo immer das Volume ihn abgelegt hat, und der Dump springt zu dem Chunk, mit dem die Datei beginnt (siehe [[term:zone|Zone]]). Eine Datei ohne Daten erscheint grau, wie eine leere Partition. Ein Doppelklick auf eine Zeile öffnet ihre Bytes in einem [[topic:fragments|Fragmentbereich]]; eine Datei des Volumes öffnet sich als ihr aus den Chunks zusammengesetzter Inhalt, mit dem Abzeichen **Zusammengesetzt**, und wird beim Zurückschreiben an dieselben Stellen gelegt. Die Detailliste unter dem Baum enthält die Felder des Headers dieser Zeile so, wie sie in der Datei stehen.

## Region bereinigen

Die Schaltfläche **Clear ME** in der Registerkartenzeile setzt die ME-Region in den Werkszustand zurück. Die Region einer benutzten Platine enthält Daten, die für genau einen PCH geschrieben wurden; auf einem anderen PCH sind sie ungültig. Das Bereinigen entfernt diese Daten und behält die Firmware und die OEM-Einstellungen; beim ersten Start legt die Engine ihre Daten neu an. Die Funktion ist für CSME 11 bis 16, 18 und 19 verfügbar und lässt sich in einem Schritt widerrufen. Vor der Änderung werden die Bereiche aufgeführt, die neu geschrieben werden. Die Schaltfläche ist nicht verfügbar, wenn die Region sich bereits im Werkszustand befindet oder die Datei schreibgeschützt ist.

Bei CSME 11 bis 14 liegen die OEM-Einstellungen im Dateisystem selbst, in der Datei `fitc.cfg`. Ist nach einem Firmware-Update eine frühere `intel.cfg` in der Region verblieben, wird sie durch die Datei für diese Version ersetzt, sofern ByteRipper sie enthält. Fehlt `fitc.cfg`, wird sie bei CSME 11 und 12 aus den Arbeitsdateien der ME wiederhergestellt. Verschlüsselte Einstellungen, etwa der HDCP-Port, sind dort nicht lesbar. **Clear ME** führt diese Einstellungen auf und bietet an, sie aus einer anderen Datei zu übernehmen: aus dem BIOS des Herstellers oder einem Dump der gleichen Platine mit `fitc.cfg` im MFS. Ohne Datei erhalten die verschlüsselten Einstellungen die Standardwerte von Intel. Geprüft wird nur die ME-Version: Ob die Datei zur gleichen Platine gehört, müssen Sie selbst sicherstellen. Lässt sich eine Datei weder ersetzen noch wiederherstellen, ist zum Bereinigen eine Datei erforderlich, die sie enthält.

! Das Bereinigen ändert weder die Fuses des PCH noch die Einstellungen für End of Manufacturing oder den Flash-Descriptor. Prüfen Sie vor dem Schreiben des Flash-Chips die Zeile **EOM on First Boot**: Auf einem neuen PCH ist das Schließen von Manufacturing unumkehrbar. Bewahren Sie den ursprünglichen Dump auf.

## Flash-Descriptor entsperren

Die Schaltfläche **Unlock FD** neben **Clear ME** öffnet im [[term:flash-descriptor|Flash-Descriptor]] die Zugriffsrechte auf alle Regionen und schaltet in der ME-Konfiguration **EOM on First Boot** aus. Danach schließt der erste Start auf einem neuen PCH Manufacturing nicht. Die Funktion ist für ein vollständiges Image mit CSME 11 bis 16, 18 und 19 verfügbar, das mit einem Descriptor beginnt, und lässt sich in einem Schritt widerrufen.

In einer initialisierten Region enthält das Dateisystem eine eigene Kopie dieser Einstellung, die **Unlock FD** nicht ändert. Führen Sie für einen neuen PCH auch **Clear ME** aus.

! Ein offener Descriptor ist nur für die Reparatur vorgesehen. Stellen Sie nach der Prüfung der Platine die werkseitigen Zugriffsrechte aus dem ursprünglichen Dump wieder her.

## Was das Werkzeug meldet

- **Ob das Image ME-Firmware enthält und in welcher Version.** Eine Region, die aus `FF` besteht, enthält keine. Die Version gibt die Plattformgeneration an, für die die Firmware gebaut wurde.
- **Ob die Region vollständig ist.** Der Baum führt die Partitionen auf, die die Tabelle [[term:fpt|$FPT]] deklariert. Eine Partition, deren Bytes fehlen, oder eine, deren deklarierte Länge nicht zur Region passt, wird eigens ausgewiesen.
- **Ob die Region eine Konfiguration enthält und welcher Art.** Platinenspezifische Einstellungen liegen in der [[term:mfs|MFS]]-Konfiguration und in der [[term:oem-config|OEM-Konfiguration]]; die Zeile **File System State** nennt, in welchem der drei Zustände sich das Dateisystem befindet.

! Die Engine prüft ihren Code und ihre geschützten Dateien, bevor sie sie verwendet. An Ort und Stelle geänderten Code oder eine so geänderte geschützte Datei nimmt sie nicht an, und kein Editor erzeugt eine Manifest-Signatur, die die Engine annimmt. Was die Zustände der Region bedeuten und was aus dem Übertragen einer Region zwischen Platinen folgt, steht unter [[topic:recipe-me-check|Den ME-Bericht lesen]].

## Die Begriffe des Werkzeugs

Zu jeder Abkürzung in diesem Bereich gibt es einen Glossareintrag: Zeile auswählen und das **?** neben der Detailliste drücken, um den Eintrag zu genau dieser Zeile zu öffnen; das ME-Glossar als Ganzes öffnen Sie aus dem Inhaltsverzeichnis der Hilfe.

Woher die Decodierung stammt und wie weit sie belastbar ist, steht unter [[topic:provenance|Woher dieses Wissen stammt]].
