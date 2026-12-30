@source-sha 8be7ec78540389880f593d7bdc4cac3a952ca450084c17a4237ca2e724a11429
@term flash-descriptor
@name Flash Descriptor
@short Die ersten `0x1000` Bytes eines Intel-Flash-Images: die Karte des Chips.

Der Descriptor liegt ganz am Anfang des Dumps und gibt an, wo jede [[term:region|Region]] beginnt und endet, welche [[term:flash-master|Master]] sie lesen oder beschreiben dürfen und wie die Straps des Chips gesetzt sind.

Er ist die einzige Struktur hier mit echter Hersteller-Dokumentation — beschrieben in Intels Programming Guides zum Chipsatz —, sodass die Angaben des Werkzeugs dazu auf mehr als Reverse Engineering beruhen.

Die Chipsatz-Generation steht nicht im Descriptor. ByteRipper erkennt sie daran, wo der Descriptor seine Abschnitte ablegt und wie lang sie sind — nach denselben Regeln wie flashrom —, und nennt sie in den Details unter **Chipsatz**. Generationen mit gleichem Aufbau lassen sich nicht unterscheiden und werden gemeinsam genannt, etwa Alder Point / Raptor Point; ein Aufbau, den keine Regel erfasst, wird wie der nächstliegende bekannte gelesen und als vermutet gekennzeichnet. Von der Generation hängt ab, wie der Rest zu lesen ist: wie viele Regionen die Tabelle enthält, ob die Masken eines Masters ein Byte oder zwölf Bit breit sind und was ein Taktcode bedeutet.

Aus dem Komponentenabschnitt nennen die Details die Größe jedes Flash-Chips, für den das Image ausgelegt ist (**Größe der Flash-Chips**), bei zwei Chips die Adresse, an der der zweite beginnt; die SPI-Takte, mit denen der Chipsatz ID und Status des Chips liest, schreibt und löscht sowie Fast Read ausführt; und die Opcodes, die der Chipsatz nicht an den Chip sendet (**Gesperrte Opcodes**). Ein Ersatzchip muss für diese Takte ausgelegt sein. Ergeben die Chips zusammen eine andere Länge als der Dump, wird die Zeile hervorgehoben: Der Dump enthält nur einen von zwei Chips oder wurde mit falscher Größe gelesen. Die **Regionstabelle** listet jede Region mit Anfang und Ende so, wie der Descriptor sie angibt. Die Tabelle **Zugriffsrechte der Regionen** nennt die Lese- und Schreibmasken jedes Masters, und die **BIOS-Zugriffstabelle** liest sie Region für Region für den Host. Unter der zweiten gibt eine Zeile an, was die Masken ergeben: der Host darf alle Regionen lesen und schreiben — so wird ein Service-Image üblicherweise gebaut —, oder der Zugriff ist eingeschränkt — so wird ein Serien-Image üblicherweise gebaut. Diese Zeile ist ein Anzeichen und keine Garantie: Flash-Image-Tool-Versionen vor der End-of-Manufacturing-Einstellung änderten diese Masken nicht, daher können eine serienmäßig wirkende Tabelle und eine nicht gesetzte Einstellung zum selben Image gehören. Die Tabelle **PCH-Straps** listet die [[term:soft-straps|Soft-Strap]]-Wörter des Descriptors und benennt die Felder, die die Aufteilung des Chipsatzes hineinlegt — die eigene von Flash Image Tool oder die aus Intels SPI Programming Guide bei den Generationen davor —, und das Bit, mit dem die ME per Software stillgelegt wird, hat eine eigene Zeile ([[term:hap|HAP-Bit]]). Bei einem Abschnitt, dessen Aufteilung im Programm vorliegt, nennen die Straps außerdem **GPR0** und den **eSPI-Takt**. Ein GPR0-Bereich, der Schreibzugriffe verweigert, ist neben den Masken der Master der zweite Grund, warum sich eine Region aus dem Betriebssystem nicht beschreiben lässt.

Ist der Descriptor beschädigt, ist jede danach gerechnete Adresse unzuverlässig.

@see term:region
@see topic:tool-uefi

@term flash-master
@name Flash Master
@short Ein Gerät auf der Platine, das auf den Flash-Chip zugreifen kann: BIOS, ME, GbE oder EC.

Der [[term:flash-descriptor|Descriptor]] vergibt Rechte nicht an Programme, sondern an *Master* — die vier Anfrager, die der Chipsatz auf seinem SPI-Bus auseinanderhält:

- **BIOS** — der Host, also alles, was die CPU ausführt: die Firmware selbst oder ein Flash-Werkzeug unter dem Betriebssystem.
- **ME** — die [[term:me|Management Engine]], die ihre eigene Region schreibt.
- **GbE** — der kabelgebundene Netzwerk-Controller, für seine eigene Region.
- **EC** — der [[term:ec|EC-Controller]], und nur im Descriptor der Version 2, ab Skylake.

Jeder Master hat eine Lese- und eine Schreibmaske, ein Bit je [[term:region|Region]]. Die Masken regeln nur das Lesen und Schreiben über den Chipsatz: ein [[term:programmer|Programmer]] beachtet sie nicht, und die Bytes werden in jede Region geschrieben. Der Unterschied zeigt sich beim nächsten Start — das [[term:acm|ACM]] prüft den Bootblock, die Engine ihre eigene Region —, und eine Änderung im [[term:ibb|IBB]] oder in der ME-Region ist dann geschrieben und abgewiesen. Was diese Prüfungen nicht abdecken, bleibt geschrieben und läuft.

@see topic:flash-writes
@see term:flash-descriptor

@term descriptor-mode
@name Deskriptor-Modus
@short Ob der Chipsatz den Flash als ein durchgehendes BIOS liest oder als Karte aus Regionen.

Bis zum ICH7 enthielt ein Firmware-Chip BIOS-Code und sonst nichts: keinen Deskriptor, keine Regionen, keine Zugriffsrechte. Ab dem ICH8 kann der Chipsatz auf zwei Arten starten. Der **Deskriptor-Modus** legt einen [[term:flash-descriptor|Flash-Deskriptor]] in die ersten `0x1000` Bytes, teilt den Chip in [[term:region|Regionen]] mit eigenen Rechten und macht [[term:me|Management Engine]], [[term:gbe-region|GbE-Region]] und [[term:soft-straps|Soft-Straps]] überhaupt erst möglich. Der **Modus ohne Deskriptor** ist die alte durchgehende Aufteilung.

Jeder aktuelle Intel-PCH verlangt einen gültigen Deskriptor; den Modus ohne Deskriptor gibt es nicht mehr. Ein Dump von einem heutigen Board ohne die Signatur `0FF0A55A` am Anfang ist also schlecht gelesen oder unvollständig und keine alte Aufteilung.

Ein Board im Deskriptor-Modus kann seine Firmware außerdem auf **zwei Flash-Chips** verteilen. Das Abbild ist dann beides hintereinander — 4 MB gefolgt von 2 MB ergeben ein Abbild von 6 MB — und beide müssen gelesen und zusammengefügt werden, bevor sich hiervon irgendetwas parsen lässt. Genau dafür ist das [[topic:join-duplicate|Zusammenfügen eines zweiten Dumps]] da.

@see term:flash-descriptor
@see topic:join-duplicate

@term soft-straps
@name Soft-Straps
@short Einstellungen für Chipsatz und CPU, die im Deskriptor liegen und beim Einschalten gelesen werden, vor jeder Firmware.

Ein Strap ist ein Konfigurationsbit, das das Silizium selbst liest. Hard-Straps sind Widerstände auf dem Board; Soft-Straps sind dasselbe, nur im [[term:flash-descriptor|Deskriptor]] — nur deshalb stehen sie überhaupt im Dump.

Die PCH-Straps legen fest, wie viele Flash-Chips es gibt, wie schnell sie getaktet werden dürfen, ob der Bus im Dual- oder Quad-Modus läuft, und enthalten unter vielem anderen das [[term:hap|HAP-Bit]], mit dem die Management Engine per Software stillgelegt wird. Die CPU-Straps sind überwiegend Debug-Einstellungen: Kernzahl, Hyper-Threading.

Die Details des Deskriptors listen jedes PCH-Strap-Wort in der Tabelle **PCH-Straps**, mit seinem Offset im Dump und seinem Wert; die Tabelle ist zunächst eingeklappt, ein Klick auf ihre Überschrift klappt sie auf. Der Offset jedes Worts ist ein Link: Ein Klick darauf umrandet das Wort im Dump. Zwei Dumps desselben Boards lassen sich damit Wort für Wort vergleichen.

Woraus der Abschnitt besteht, kommt aus Intels eigener Aufteilung — der, die die ausführbaren Dateien des Flash Image Tool mitbringen, also des Werkzeugs, das diesen Abschnitt schreibt. Die Felder sind nach dem Wort gruppiert, in dem sie liegen, mit einem eingeklappten Abschnitt je Wort. Die Zeile des Abschnitts nennt das Wort (`PCHSTRPn`), den gemeinsamen Teil der Namen seiner Felder — den Block des Chipsatzes, zu dem sie gehören, etwa `SPI` oder `GPCOM4_gpio_sstrap`; einen eigenen Namen gibt das Werkzeug einem Wort nicht, und weitere Angaben macht es dazu nicht — und die Adresse des Worts, einen Link, der das Wort im Dump umrandet. Ein Klick auf die Zeile klappt den Abschnitt auf, und er bleibt auf anderen Knoten aufgeklappt. Darin ist jedes Feld eine eigene Zeile: der Name, den das Werkzeug ihm gibt, ohne das Präfix, mit dem jedes von ihnen beginnt; seine Bits; der Wert in diesem Dump und der Wert, den das Werkzeug hineinschreibt. **Eine Zeile, in der diese beiden Werte auseinandergehen, ist ein Feld, das die Platine selbst gesetzt hat.** Sein Wert ist fett gesetzt, und die Zeile des Abschnitts nennt, wie viele solcher Felder er enthält — ein vom Build geändertes Wort ist so zu erkennen, ohne den Abschnitt aufzuklappen. Ein Feld, das das Werkzeug reserved oder spare nennt, wird so benannt, und weiter wird nichts darüber behauptet. Das Bit, mit dem die Management Engine per Software stillgelegt wird, ist dort ebenfalls eine Zeile (siehe [[term:hap|HAP-Bit]]): Keine Aufteilung nennt es, deshalb ist es nach den beiden Werkzeugen benannt, die es verwenden, und als kein Feld der Aufteilung hat es keinen Standardwert.

Die Aufteilungen werden je Länge des Abschnitts geführt — nach der Anzahl Wörter, die der Deskriptor angibt —, weil diese eine von der anderen unterscheidet, und das Programm führt die Längen, die in seinen Dumps vorkamen. Ein Abschnitt einer Länge, die nicht darunter ist, wird als Zahlen allein gezeigt, und über seine Bits wird nichts behauptet.

Drei Auswertungen stehen als eigene Zeilen über der Tabelle. Das Bit, mit dem die Management Engine per Software stillgelegt wird, steht immer dort (siehe [[term:hap|HAP-Bit]]): Keine Aufteilung nennt es, deshalb liest das Programm es an der Position, die ifdtool und me_cleaner verwenden. **GPR0** — ein Bereich des Flash, den der Chipsatz dem Host verweigert, gleich was die Zugriffsmasken der Master erlauben, und der Bereich, unter den coreboot die ME-Region legt — und der **eSPI-Takt**, der Takt des Busses zum EC-Controller, werden gezeigt, wo die Aufteilung des Abschnitts sie nennt; ein Abschnitt ohne vorliegende Aufteilung zeigt keines von beiden.

@see term:flash-descriptor
@see term:hap

@term region
@name Region
@short Ein Bereich des Flash auf oberster Ebene, vom Descriptor festgelegt.

Der Descriptor teilt den Chip in Regionen — Descriptor, BIOS, ME, GbE, PDR, EC und weitere —, jede mit Anfangs- und Endadresse. Eine Region ist die Einheit, die üblicherweise zwischen Images übertragen wird: Jede ist ein für sich geschlossenes Format.

@see term:flash-descriptor
@see term:bios-region
@see term:me-region

@term bios-region
@name BIOS-Region
@short Die Firmware, die der Prozessor ausführt: Volumes, Dateien und Sektionen.

Die größte Region der meisten Images. In ihr liegen [[term:volume|Firmware-Volumes]] und darin die [[term:ffs-file|Dateien]] und [[term:section|Sektionen]], aus denen die UEFI-Firmware besteht: Startcode, Setup-Bildschirme, Treiber.

Das ist die Region, die ein Firmware-Update ersetzt, und die, um die es bei den meisten BIOS-Reparaturen geht.

@see term:volume
@see topic:tool-uefi

@term me-region
@name ME-Region
@short Intel-Management-Engine-Firmware — das Betriebssystem eines eigenen Prozessors, in einer eigenen Region.

Die ME (auf neueren Plattformen CSME) ist ein kleiner eigenständiger Prozessor im Chipsatz mit eigener Firmware, die in einer eigenen Region desselben Flash-Chips liegt. Sie läuft vor und neben der Haupt-CPU und übernimmt Energieverwaltung, Provisioning und Sicherheitsfunktionen.

Mit dem Code des BIOS selbst hat sie nichts zu tun und ist ein völlig anderes Format — deshalb hat ByteRipper dafür ein [[topic:tool-me|eigenes Panel]].

! Die ME prüft ihre eigene Firmware, bevor sie sie ausführt. Eine von Hand geänderte ME-Region ergibt keine geänderte Engine, sondern eine Platine, die hängt oder im Takt neu startet.

@see topic:tool-me
@see topic:recipe-me-check

@term gbe-region
@name GbE-Region
@short Die Konfiguration des integrierten Netzwerk-Controllers — mitsamt der MAC-Adresse der Platine.

Klein und platinenspezifisch. Wer die GbE-Region eines Spenders übernimmt, übernimmt dessen MAC-Adresse.

@see topic:recipe-board-data

@term pdr-region
@name PDR-Region
@short „Platform Data Region“ — ein Bereich, den der Platinenhersteller für Eigenes nutzen darf.

Was darin steht, hängt ganz am Hersteller. Behandeln Sie sie als möglicherweise platinenspezifisch: hat der Spender eine und Sie auch, vergleichen Sie beide, bevor Sie überschreiben.

@see topic:recipe-board-data

@term ec-region
@name EC-Region
@short Firmware für den EC-Controller — den kleinen Chip für Tastatur, Lüfter, Akku und Einschaltsequenz.

In Notebooks liegt die EC-Firmware mal als eigene Region im selben SPI-Chip wie das BIOS, mal in einem eigenen Chip. Eine Platine, die gar nicht angeht oder sofort wieder ausgeht, ist häufiger ein EC- als ein BIOS-Problem.

@term ifwi
@name IFWI
@short „Integrated Firmware Image“ — eine andere Aufteilung des ganzen Chips, zu finden auf Atom- und TXE-Plattformen.

Statt der gewohnten getrennten Regionen enthält ein IFWI-Abbild eine IFWI-Region, die in zwei **logische Bootpartitionen** geteilt ist (LBP1 und LBP2, gleich groß). Jede beginnt mit einer [[term:bpdt|BPDT]], die die darin liegenden Unterpartitionen auflistet: die Firmware der Engine, die IA-Firmware — das ist das BIOS —, die des Power-Management-Controllers, den CPU-Mikrocode. Eine eigene logische Datenregion enthält die nichtflüchtigen Daten und das UEFI-[[term:nvram|NVRAM]].

Üblich dort, wo die Firmware auf eMMC statt auf einem SPI-Baustein liegt.

@see term:bpdt
@see term:region

@term volume
@name Firmware-Volume (FV)
@short Ein Container in der BIOS-Region, der Dateien enthält. Sein Header beginnt mit `_FVH`.

Ein Firmware-Volume ist die Einheit, auf der das Dateisystem der Firmware aufbaut. Eine BIOS-Region enthält meist mehrere: ein Boot-Block-Volume, ein oder mehrere Haupt-Volumes, ein NVRAM-Volume.

Der Header eines Volumes nennt seine Länge und seine eigene Prüfsumme, und der Platz hinter der letzten Datei ist sein **freier Speicher** — daran sieht man, wie viel noch hineinpasst.

@see term:ffs-file
@see term:free-space

@term ffs-file
@name FFS-Datei
@short Eine Datei in einem Firmware-Volume, identifiziert über eine [[term:guid|GUID]].

Dateien sind das, was ein Volume enthält. Jede hat eine GUID statt eines Namens, einen Typ (Treiber, Anwendung, Rohdaten, Volume-Abbild) und einen Header mit eigenen Prüfsummen. In einer Datei liegen [[term:section|Sektionen]].

Eine Zeile mit lesbarem Namen wie „DxeCore“ ist eine FFS-Datei, deren GUID der [[topic:databases|Katalog]] kennt.

Das Statusbyte im Header hält fest, wie weit das Schreiben der Datei gekommen ist: Header geschrieben, Daten geschrieben, zur Aktualisierung markiert, gelöscht. Es kann den Header auch als ungültig markieren; die Firmware übernimmt die Datei dann nicht. ByteRipper liest das Byte sowohl unter der Löschpolarität des Volumes als auch unter dem eigenen Polaritätsbit der Datei. Markiert es den Header in beiden Fällen als ungültig, steht in der Zeile **State** **Header als ungültig markiert**, und beide Prüfsummen werden als nicht geprüft statt als falsch angezeigt: Eine Datei, die die Firmware übergeht, braucht keine gültige Prüfsumme, und **Fix Checksum** hat nichts zu schreiben. Eine Datei, die unter einer der beiden Lesarten gültig ist, wurde unter der anderen Polarität geschrieben und wird wie gewohnt geprüft.

@see term:section
@see term:pad-file

@term pad-file
@name Padding-Datei
@short Eine Datei, die es nur gibt, damit die nächste echte Datei dort beginnt, wo sie soll.

Eine GUID hat sie nur, weil jeder Datei-Header eine hat — in der Regel lauter Einsen —, und sie benennt nichts. Ist sie leer, kann sie unbedenklich übergangen werden; der Baum führt sie nur auf, wenn **Leeres Padding anzeigen** angehakt ist.

Leer ist eine Padding-Datei allerdings nicht immer. Die Datei unmittelbar vor der Volume Top File enthält häufig die Startup AP data: einen Sprung, den die übrigen Prozessorkerne beim Start als Erstes ausführen und der sie zu ihrem Einsprungpunkt in der Volume Top File führt. Ihre Adresse ist fest vorgegeben. ByteRipper zeigt eine solche Datei als **Padding-Datei mit Startup AP data** an; sie darf weder verschoben noch überschrieben werden. Andere Daten in einer Padding-Datei erscheinen als **Nicht-UEFI-Daten**, die Datei selbst als **Nicht leere Padding-Datei**, und die Analyse meldet dies. Mitunter legt der Hersteller dort eigene Strukturen ab, etwa ein Boot-Guard-Key-Manifest; in anderen Fällen handelt es sich um eine Beschädigung.

@term section
@name Sektion
@short Ein Teil einer FFS-Datei: ihr Code, ihr Name, ihre Version oder ein ganzes weiteres Volume.

Eine Datei besteht aus Sektionen, und Sektionen können ineinander liegen. Die üblichen sind das ausführbare Abbild (PE32), eine komprimierte Sektion (die wiederum Sektionen enthält), eine Oberflächensektion (der lesbare Name der Datei) und eine Versionssektion.

Eine **komprimierte Sektion** kann ByteRipper entpackt öffnen — das Werkzeug klappt sie auf und zeigt, was wirklich darin enthalten ist.

@see topic:fragments

@term free-space
@name Freier Speicher
@short Der unbeschriebene Rest eines Volumes hinter seiner letzten Datei.

Das Werkzeug führt ihn mit Absicht auf: daran sieht man, ob noch ein Modul in ein Volume passt, und seine Größe ist eine schnelle Probe darauf, dass das Längenfeld des Volumes stimmt.

@see term:padding

@term bios-guard-update
@name Update-Datei für AMI BIOS Guard
@short Ein BIOS-Update des Herstellers für eine Platine mit Intel BIOS Guard: die BIOS-Region in signierten Blöcken, davor eine Tabelle, die ihre Bereiche aufführt.

Auf einer Platine mit Intel BIOS Guard schreibt nicht das BIOS selbst die BIOS-Region, sondern der Chipsatz, und zwar nur in Blöcken, die der Hersteller signiert hat. Das Flash-Programm von AMI nimmt das Update als Datei aus solchen Blöcken entgegen. AMI selbst nennt das Format PFAT; ASUS liefert die Datei unter Modell und BIOS-Version aus, etwa `X1704VAPF.306`. Am Anfang der Datei steht eine Tabelle, die die Region in benannte Bereiche gliedert — `FV_MAIN_WRAPPER`, `NVRAM`, `OA_TABLE` — und zu jedem den Schalter des Flash-Programms (`/P`, `/N`, `/OA`) und die Zahl der Blöcke angibt, aus denen er besteht. Jeder Block enthält seine Daten, das Skript, mit dem der Chipsatz sie schreibt, und die Signatur des Herstellers.

Das [[topic:tool-uefi|UEFI-Werkzeug]] zeigt eine solche Datei als eine Zeile `AMI BIOS Guard update`, die Tabelle und Blöcke umfasst. Ihre Details nennen die Plattform, für die die Blöcke bestimmt sind, deren Anzahl, die Größe der Region und die Tabelle selbst. Aufgeklappt zeigt die Zeile die BIOS-Region, die sich aus den hintereinandergelegten Daten der Blöcke ergibt, gegliedert nach den Bereichen der Tabelle; jeder Bereich lässt sich wie eine BIOS-Region zu seinen Volumes aufklappen. Die Region wird aus der Datei zusammengesetzt und ist darin nicht am Stück enthalten: **Zusammengesetzte BIOS-Region öffnen** und **Zusammengesetzte BIOS-Region sichern unter…** im Kontextmenü der Zeile liefern sie als Datei, und die Einträge der Zeilen darin nennen die Bytes entpackt, wie bei einer komprimierten Sektion. Was der Hersteller hinter die Blöcke legt — in den Dateien von ASUS ein Volume mit einem [[term:me|ME]]-Update-Image —, erscheint als Zeilen neben dem Update.

Der Inhalt der Datei wird gelesen, aber nicht zurückgeschrieben: Die Blöcke sind signiert, und **In der Quelle aktualisieren** lehnt eine Änderung innerhalb der Region ab. Die BIOS-Region eines Dumps wird mit einer solchen Datei über **Mit PFAT-Update-Datei vergleichen…** im Kontextmenü der Zeile der Region verglichen. Der Aufbau der Datei ist nicht veröffentlicht; er wurde durch den Vergleich einer ASUS-Update-Datei mit einem Dump derselben Platine ermittelt. Skripte und Signaturen werden nicht geprüft.

@see term:bios-region
@see term:volume

@term amd-psp
@name AMD-PSP-Verzeichnisse
@short Wie der Flash-Speicher einer AMD-Platine für den Platform Security Processor aufgeteilt ist: die Embedded Firmware Structure, die PSP- und BIOS-Verzeichnisse und die Firmware, die sie aufführen.

Auf einer AMD-Platine gehört der erste Teil des Flash-Speichers dem Platform Security Processor (PSP), einem Prozessor im Inneren der CPU, der vor den x86-Kernen startet und das Speichertraining, die SMU-Firmware, den [[term:microcode|Microcode]] und das BIOS selbst lädt. All das findet der PSP über die Embedded Firmware Structure (EFS), eine kleine Tabelle, die mit den Bytes `AA 55 AA 55` an einer von wenigen festen Adressen beginnt — auf den vorliegenden Platinen `0x20000` oder `0xFA0000` —, und über die Verzeichnisse, auf die die EFS verweist:

- **PSP-Verzeichnisse**, `$PSP` und die zweite Ebene `$PL2`, führen die eigene Firmware des PSP auf: seinen Bootloader, sein Trusted OS, die SMU-Firmware, die Schlüssel von AMD, das ABL-Speichertraining.
- **BIOS-Verzeichnisse**, `$BHD` und `$BL2`, führen auf, was der PSP für das BIOS vorbereitet: die Speicherkonfiguration APCB, die PMU-Firmware je Speicherart, die Microcode-Patches und das BIOS-Image samt der Speicheradresse, an die es kopiert wird.
- **Kombi-Verzeichnisse**, `2PSP` und `2BHD`, enthalten je einen Satz Verzeichnisse für jede Prozessorfamilie, die die Platine aufnimmt, ausgewählt nach der PSP-ID. Neuere Platinen halten die zweite Ebene zweifach vor, in den Slots A und B, jeweils hinter einem Image-Slot-Header.

Das [[topic:tool-uefi|UEFI-Werkzeug]] zeigt die EFS, jedes Verzeichnis und jedes Stück Firmware, das ein Verzeichnis aufführt, als eigene Zeile, benannt nach den Typnamen von AMD, wie PSPTool und coreboot sie verwenden — `PSP_FW_BOOT_LOADER`, `APCB`, `PMU_CODE`, `MICROCODE_PATCH` —, mit der Instanz, wo es einen Typ mehrfach gibt. Die Details eines Verzeichnisses führen seine Einträge auf: Typ, Größe, Adresse und Merkmale; ein Klick auf einen Eintrag führt zu seiner Zeile. Die Details eines Firmware-Stücks nennen die Verzeichnisse, die es aufführen. Ein Verzeichnis enthält eine Fletcher-32-Prüfsumme, die das Werkzeug prüft wie die eines Volumes; eine falsche wird markiert, und **Fix Checksum** schreibt den richtigen Wert.

Manche Platinen legen das BIOS-Image in der eigenen Form des PSP komprimiert ab: ein zlib-Datenstrom hinter einem 256 Byte langen Header, ohne FFS-Struktur darum. Seine Zeile lässt sich wie eine komprimierte Sektion aufklappen und zeigt das Volume, zu dem es sich entpackt. Der Inhalt lässt sich lesen, als Bereich öffnen und mit **In der Quelle aktualisieren** zurückschreiben; das Image wird dabei erneut komprimiert. Ob der PSP das Ergebnis annimmt, lässt sich nicht sicher sagen: Das Verhalten seines Dekompressors und die Art, wie er die Integrität des ursprünglichen zlib-Blocks prüft, sind nicht dokumentiert. Das Programm warnt deshalb zuerst und schreibt erst nach **Trotzdem aktualisieren**.

Nicht geprüft werden die Signaturen der PSP-Firmware — die Schlüssel gehören AMD — und der Inhalt der einzelnen Stücke über Typ und Größe hinaus. AMD dokumentiert die Typnummern nur zum Teil; einen Typ, den das Werkzeug nicht kennt, zeigt es mit seiner Nummer. Firmware, die in einem FFS-Volume oder über dessen Grenze hinweg liegt, behält die Zeilen des Volumes; ihr Eintrag im Verzeichnis führt dorthin. Für UEFITool ist all das Padding, und die Spalte „Typ“ weist es so aus.

@see term:microcode
@see term:padding

@term gpnv
@name GPNV-Speicher
@short Ein Speicher von AMI, in dem ASUS die im Werk geschriebenen Angaben zum Gerät ablegt: Seriennummern, Modell, Windows-Schlüssel. In der Werkstatt heißt er DMI-Bereich.

ASUS-Notebooks mit AMI-Firmware legen die Identität des Geräts in einem GPNV-Speicher ab: die Seriennummern der Platine und des Geräts, die Teilenummer, das Modell, den Windows-Produktschlüssel sowie das Laufwerk und die Speichermodule, mit denen das Gerät das Werk verlassen hat. Wird die Firmware einer Platine durch den Dump eines anderen Geräts desselben Modells ersetzt, hat die Platine dessen Nummern, sofern dieser Bereich nicht übernommen wird; deshalb nennt die Werkstatt ihn DMI-Bereich. Der Speicher besteht aus Einträgen mit vierstelligen Namen — `MFG0`, `OA30`, `_DMI`, `CNFG`. Ein geänderter Eintrag wird vollständig hinter den letzten geschrieben und der vorige als ersetzt markiert; gelöscht wird erst der ganze Speicher.

Das [[topic:tool-uefi|UEFI-Werkzeug]] zeigt den Speicher als Zeile `GPNV` mit einer Zeile je Eintrag. Die Zeile eines Eintrags nennt den Text in seinen Daten, die eines `OA30`-Eintrags den Produktschlüssel, und die Spalte „Subtyp“ gibt an, ob der Eintrag gültig oder eine ersetzte Kopie ist. Die Details des Speichers führen die gültigen Einträge unter **Gültige Einträge** auf; ein Klick auf den Namen eines Eintrags öffnet seine Zeile. Auf den AMD-Platinen füllt der Speicher ein eigenes Volume, `3F8E4F19-8523-407F-8ACB-C562F5A36D35`, 32 KB groß; auf den Intel-Platinen liegt er im [[term:padding|Padding]] hinter dem [[term:nvram|NVRAM]]. Um den Bereich in einen anderen Dump zu übernehmen, kopiert man dieses Volume oder diesen Padding-Abschnitt vollständig an dieselbe Adresse.

ASUS und AMI haben den Aufbau nicht veröffentlicht; er wurde aus zwei ASUS-Dumps erschlossen. Die Details eines Eintrags benennen daher keine Felder, sondern führen den Text in seinen Daten mit seinem Offset auf, denn die Bedeutung der Felder ist aus ihren Werten erschlossen, nicht dokumentiert. Für UEFITool ist der Speicher Padding, und die Spalte „Typ“ weist ihn so aus.

@see term:nvram
@see term:padding

@term sound
@name Audio
@short Ein Klang, den die Firmware abspielt, abgelegt als gewöhnliche WAV-Datei.

Manche Platinen spielen beim Start einen Klang ab, ASUS-Platinen beim POST. Die Firmware legt ihn als WAV-Datei ab — in den vorliegenden Dumps als gesamten Datenteil einer Freeform-Datei, dort, wo die Sections der Datei stünden. Für UEFITool sind diese Bytes keine Sections, sondern [[term:non-uefi-data|Nicht-UEFI-Daten]]; das [[topic:tool-uefi|UEFI-Werkzeug]] liest sie ebenso und zeigt die Audiodatei als Zeile innerhalb dieser Daten, benannt nach Abtastrate und Kanälen, etwa `WAV, 44100 Hz, Stereo`.

Eine Audiodatei wird an ihrem RIFF-Kopf erkannt und nur dann übernommen, wenn sich ihre Chunks bis zur Formatangabe und zu den Daten lesen lassen. Die Details nennen Kodierung, Abtastrate, Bits pro Abtastwert, Kanäle und Dauer; darunter spielt ein Player sie ab. **… sichern unter…** schlägt eine `.wav`-Datei vor, die jeder Player öffnet.

Für UEFITool ist eine Audiozeile Padding, und die Spalte „Typ“ weist sie so aus.

@see term:non-uefi-data
@see term:picture

@term hp-signature-block
@name HP-Signaturblock
@short Ein Block, in dem HP festhält, welche Teile des Images signiert sind, samt Signatur und BIOS-Version.

HP-Platinen legen einen solchen Block an einer 4-KiB-Grenze im [[term:padding|Padding]] ab, unmittelbar vor dem, was er signiert: einen vor dem Haupt-Volume und auf den neueren Platinen einen zweiten vor dem Bootblock. Er nennt zwei Bereiche des Flash-Speichers über ihre Adressen, enthält eine RSA-Signatur — RSA-3072 auf den neueren Platinen, RSA-2048 auf den älteren — sowie einen kurzen Eintrag mit der BIOS-Version, etwa `V77`, und deren Datum. Das [[topic:tool-uefi|UEFI-Werkzeug]] zeigt den Block als eigene Zeile, benannt nach dieser Version, und markiert beide Bereiche als geschützt, so wie die Bereiche von [[term:boot-guard|Boot Guard]] und der Hash-Tabellen der Hersteller: Nach einer Änderung darin schlägt die Prüfung durch die Firmware fehl.

HP hat den Aufbau nicht veröffentlicht; er wurde aus vier Dumps von HP-Platinen mit Intel und AMD erschlossen und ist nur teilweise gesichert. Der Block vor dem Haupt-Volume enthält einen SHA-384 seines zweiten Bereichs: Das Werkzeug berechnet ihn und meldet das Ergebnis in der Tabelle **Signierte Bereiche** in den Details des Blocks. Was der Hashwert im anderen Block abdeckt, ist nicht bekannt; ein Block der älteren Version enthält keinen Hashwert seiner Bereiche, und die Signatur lässt sich überhaupt nicht prüfen, weil der öffentliche Schlüssel von HP nicht im Block liegt. Diese Bereiche werden markiert und als ungeprüft gemeldet, was nichts gegen das Image besagt.

Für UEFITool ist der Block Padding, und die Spalte „Typ“ weist ihn so aus.

@see term:boot-guard
@see term:padding

@term padding
@name Padding
@short Raum zwischen Strukturen, in den nichts geschrieben wurde.

Gelöschtes Padding ist die Füllmasse eines Dumps — meist `FF`. Der Baum blendet es aus, bis Sie danach fragen: ein großer Dump enthält sehr viel davon, und eine solche Zeile enthält keine Information.

Padding, das **Daten enthält**, wird immer aufgeführt: da liegt etwas, ob der Parser es versteht oder nicht.

Erweisen sich diese Daten als Bild — etwa als JPEG-Boot-Logo —, erhält es eine eigene Zeile; siehe [[term:picture|Bild]]. Für UEFITool bleibt eine solche Zeile Padding.

@see term:free-space

@term picture
@name Bild
@short Ein Logo, ein Symbol oder ein Startbildschirm, den die Firmware als gewöhnliche Bilddatei ablegt: JPEG, PNG, GIF oder BMP.

Die meisten Bilder einer Firmware bilden den Datenteil einer Raw-[[term:section|Section]]: das Boot-Logo, der Startbildschirm des Herstellers, die Symbole des Setup-Bildschirms, häufig innerhalb eines komprimierten Volumes. Manche Hersteller legen das Boot-Logo außerhalb aller Volumes im [[term:padding|Padding]] ab. Das [[topic:tool-uefi|UEFI-Werkzeug]] erkennt alle vier Formate an beiden Stellen und zeigt jedes Bild als eigene Zeile, benannt nach Format und Größe in Pixeln, etwa `BMP 300×300` oder `JPEG 800×480`.

Manche Firmware legt mehrere Bilder hintereinander in einer einzigen Raw-Section ab — eine Reihe von Startbildschirmen oder von Symbolen. Ein solcher Datenteil wird wie in UEFITool als Raw-Bereich gelesen, und jedes Bild wird zu einer Zeile der Section.

Ein Bild wird an seinen Anfangsbytes erkannt und nur dann übernommen, wenn sich seine Struktur bis zum Ende lesen lässt: bei JPEG die Segmente bis zur Endmarke, bei PNG die Chunks bis `IEND`, bei GIF die Blöcke bis zum Abschlussbyte, bei BMP der Kopf samt der darin angegebenen Größe. Daraus ergibt sich zugleich die Länge, denn keines der vier Formate gibt sie an einer einzigen Stelle an.

Die Details nennen das Format — mit `JFIF` oder `Exif`, der GIF-Version oder der Farbtiefe eines BMP — sowie die Größe in Pixeln und zeigen darunter das Bild selbst. Ein GIF aus mehreren Bildern ist eine Animation: Die Details nennen die Zahl der **Einzelbilder**, und die Vorschau spielt sie ab. **… sichern unter…** schlägt eine Datei mit der Endung des Formats vor, die jeder Bildbetrachter öffnet.

! Gibt der Kopf eines BMP mehr Bytes an, als seine Section enthält, wird das Bild bis zum Ende der Section gezeigt, und die Details melden die angegebene Größe als Fehler: Die Zeilen jenseits des Endes fehlen im Abbild. Ein solches Logo fand sich in einem Dell-Dump.

Für UEFITool ist eine Bildzeile Padding, und die Spalte „Typ“ weist sie so aus.

@see term:section
@see term:padding

@term flash-device-map
@name Insyde Flash Device Map
@short Die Tabelle einer Insyde-Firmware, die angibt, wo jeder Bestandteil des BIOS-Abbilds liegt.

Insyde-H2O-Firmware enthält eine Tabelle mit der Signatur `HFDM`, häufig in zwei Exemplaren. Sie verzeichnet die Bestandteile des Abbilds: die Firmware-Volumes, den Variablenspeicher, die EC-Firmware, die BIOS-Versionstabelle, die Passwörter und weitere. Jeder Eintrag nennt Regionstyp, Adresse und Größe; für manche Regionen prüft die Firmware beim Start zudem einen Hash.

Ein Teil dieser Regionen liegt außerhalb aller Firmware-Volumes und besitzt keine eigene Signatur, sodass allein die Map ihre Bedeutung angibt. UEFITool stellt sie als Padding dar. ByteRipper wertet die Map aus und bezeichnet jede dieser Regionen nach ihrem Typ — **EC Firmware**, **BIOS Version Data Table**, **Lenovo User Password**; in der Spalte „Typ“ steht weiterhin Padding. Die Regionen sind Zeilen innerhalb des Paddings, das sie enthält: Das Padding behält im Baum seinen Platz und seine Grenzen, und Bytes, denen die Map nichts zuordnet, stehen als Padding-Zeilen zwischen den Regionen. Eine Region vom Typ **Variable Defaults** wird weiter zerlegt: Sie enthält die Variablenspeicher mit den Standardwerten der Einstellungen.

Eine leere Region ist gelöscht und enthält nichts. Ob dies beispielsweise bedeutet, dass kein Passwort gesetzt ist, hängt vom Hersteller ab und ist nicht dokumentiert.

Die Typbezeichnungen stammen aus UEFITool. Ein dort unbekannter Typ erscheint als seine GUID.

Die Map gibt Adressen im Adressraum des Prozessors an. ByteRipper rechnet sie anhand des Endes der BIOS-Region in Adressen des Dumps um. Auf AMD-Boards endet der Dump nicht mit einer Volume Top File; dann entnimmt ByteRipper die Umrechnung dem eigenen Eintrag der Map, dem Eintrag vom Typ Flash Device Map, da die Lage der Map im Dump bekannt ist. Ist beides nicht möglich, bleiben die Regionen Padding.

Die Details der Map und jedes ihrer Einträge enthalten die Tabelle **Regionen der Flash Device Map**: je Eintrag den Regionstyp, die Adresse, unter der die Firmware die Region anspricht, den Anfang der Region im Dump, ihre Größe und das Element des Baums, das genau diesen Bereich einnimmt. Die Tabelle erfasst auch Regionen innerhalb eines Firmware-Volumes oder des Variablenspeichers, die der Baum nicht als eigene Zeilen zeigt. Lassen sich die Adressen des Dumps nicht bestimmen, wird nur die Adresse im Adressraum des Prozessors angegeben. Ein angegebener Anfang ist ein Link: Ein Klick darauf umrandet diese Region im Dump.

@see term:bvdt
@see term:ec-firmware
@see term:vss
@see term:padding

@term bvdt
@name BIOS Version Data Table
@short Der Eintrag von Insyde über die BIOS-Version, das Produkt, für das die Firmware erstellt wurde, und den zugrunde liegenden Insyde-Kernel.

Insyde-Firmware enthält eine kleine Tabelle, die mit der Signatur `$BVDT$` beginnt. Die [[term:flash-device-map|Flash Device Map]] bezeichnet ihre Region als **BIOS Version Data Table**, und die Details geben in der Tabelle **Einträge** wieder, was die Tabelle angibt, wie bei einem DMI-Bereich. Der Name jedes Eintrags ist ein Link: Ein Klick darauf umrandet im Dump die Bytes, aus denen der Wert gelesen wird.

- **BIOS-Version** — die Version in der Zählung des Herstellers, etwa `J2CN57WW` auf einem Lenovo-Board.
- **Produktname** — das Modell oder das Board, etwa `Legion 570 Series Intel`.
- **Kernel-Version** — die Version des InsydeH2O-Kernels, auf dem die Firmware aufbaut, etwa `05.43.44`.
- **Veröffentlichungsdatum** — das Datum aus dem Eintrag `$RDATE` der Tabelle.
- **Compiler** — die Version des Microsoft-Compilers, mit dem die Firmware erstellt wurde, aus dem Eintrag `$_MSC_VER=`, und die zugehörige Version von Visual Studio.
- **ESRT-Firmwareklasse** — die GUID, unter der das Betriebssystem die System-Firmware des Boards in der EFI System Resource Table führt. Windows zeigt sie als Hardware-ID `UEFI\RES_{…}` des Geräts „System Firmware“ an und ordnet ihr BIOS-Updatepakete zu; zwei Dumps mit unterschiedlicher GUID enthalten daher Firmware für unterschiedliche Boards.
- **ESRT-Version** — die neben dieser GUID gespeicherte Firmware-Version. Auf den meisten untersuchten Dumps entspricht ihr niedrigstes Byte der Build-Nummer in der BIOS-Version.

Der Eintrag `$BME$` listet Bereiche der BIOS-Region auf; die Tabelle **Bereiche in $BME$** gibt ihre Adressen im Dump an und nennt, was genau in diesen Grenzen liegt. Auf den untersuchten Dumps sind das die eigene Region der Tabelle, das Microcode-Volume und auf zwei Boards die Region der EC-Firmware. Der Anfang eines Bereichs, der im Dump liegt, ist ein Link: Ein Klick darauf umrandet diesen Bereich im Dump. Was die Firmware oder ihr Flash-Werkzeug mit diesen Bereichen macht, ist nicht dokumentiert.

Anhand der Tabelle lässt sich am schnellsten feststellen, welche Firmware ein Dump enthält und ob zwei Dumps dieselbe Version enthalten.

! Eine Spezifikation der Tabelle ist nicht veröffentlicht. Ihr Aufbau ist aus Dumps abgeleitet, und die Bedeutung des Datums ist eine Schlussfolgerung: Auf allen untersuchten Dumps stimmt es mit der BIOS-Version überein. Die Bedeutung der ESRT-Version und der Bereiche in `$BME$` ist ebenfalls aus Dumps abgeleitet; der Eintrag `$QUIRK` wird nicht ausgewertet.

@see term:flash-device-map

@term ec-firmware
@name EC-Firmware in einem BIOS-Abbild
@short Der Code des EC-Controllers, oft in der BIOS-Region abgelegt, ohne dass ihn dort etwas erwähnt.

Seit Skylake kann ein Board eine richtige [[term:ec-region|EC-Region]] haben, die der Deskriptor deklariert. Davor — und auf etlichen Boards auch danach — ist die EC-Firmware schlicht ein Block in der BIOS-Region, den der Parser als [[term:padding|Füllung]] zeigt, meist als die erste. In Insyde-Firmware benennt die [[term:flash-device-map|Flash Device Map]] diesen Block, und der Baum zeigt ihn als **EC Firmware**.

Woran man sie üblicherweise erkennt:

- **Die Größe.** Verbreitet sind 128 KB (131 072 Bytes) und 192 KB (196 608 Bytes).
- **ITE-Controller** enthalten bei Offset `0x40` oder `0x80` vom Anfang des Abbilds einen Signaturblock aus sechs `A5`-Bytes, auf den eine Kennung folgt.
- **ENE-Controller** haben keine gemeinsame Signatur. Einige Abbilder enthalten die Zeichenfolge `ENE` in den ersten Bytes; die Abbilder der Serien 904x, 905x und 9800 mit 8051-Kern erkennt ByteRipper am Code und zeigt ihr Build-Datum an.
- **Microchip-Abbilder (MEC)** beginnen mit dem Header `PHCM`. Der Header ist das Format von Microchip, bestimmt aber nicht den Chip: Auf einem Lenovo-Board mit AMD-Prozessor stammen beide Controller von ITE, und dennoch beginnt eines der Abbilder dort mit `PHCM`. Auf einem Board mit EC-Region liegen sie in dieser Region; nach derselben Quelle der Community befinden sie sich auf älteren Boards häufiger im ersten Volume der BIOS-Region.

Beginnt ein EC-Abbild am Anfang eines Padding-Blocks, der Region **EC Firmware** aus der Map oder der EC-Region des Deskriptors, benennt ByteRipper die Zeile nach diesem Abbild und gibt dessen Größe an: ein ITE-Abbild nach der Kennung hinter seinem Signaturblock, etwa **EC Firmware (ITE8380-EC-V1.43, 256 KB)** oder **EC firmware (ITE8226-EC-V0.00, 172 KB)**, ein Abbild mit dem Header `PHCM`, der weder Chip noch Version nennt, als **PHCM image**; die Details nennen das Format des Headers, den Hersteller nennen sie nicht. Enthält eine Region der [[term:flash-device-map|Flash Device Map]] ein einziges Abbild, ist die Größe die des Map-Eintrags, den gelöschten Rest eingeschlossen: Der Eintrag ist die eigene Angabe der Firmware über ihren Platz. Andernorts, auch in einer Region mit mehreren Abbildern, deren Eintrag die Größe der ganzen Region und nicht eines einzelnen Abbilds nennt, reicht ein Abbild bis zu seinem letzten beschriebenen Byte. Ein Block kann mehrere Abbilder enthalten, jedes an einer 4-KiB-Grenze — die Firmware eines zweiten Controllers oder eine zweite Kopie. Jedes Abbild erhält dann eine eigene Zeile mit seinem Namen und seiner Größe, etwa **ITE8380-EC-V0.00, 192 KB**; der Block selbst nennt keines davon — **EC Firmware**, **EC region** oder **EC firmware** —, und der Raum zwischen den Abbildern bleibt Padding. Ein Abbild, das ein früheres Byte für Byte wiederholt, trägt den Zusatz **(Kopie)**; ob der Controller es als Sicherung verwendet, ist nicht dokumentiert.

Ein ITE-Abbild muss nicht am Anfang eines Padding-Blocks stehen. Auf AMD-Boards enthält der erste Padding-Block sowohl die Daten des [[term:psp|PSP]] als auch die EC-Firmware, und die EC-Firmware kann nach diesen Daten oder vor ihnen liegen. Der Block bleibt in den Grenzen, die die umgebenden Strukturen vorgeben, und behält seinen Namen; das Abbild wird zu einer Zeile innerhalb des Blocks, zwischen Padding-Zeilen für die Bytes davor und danach, etwa **EC firmware (ITE8380-EC-V0.00, 108 KB)**. Seine Größe reicht bis zum letzten beschriebenen Byte, jedoch nicht über das erste PSP-Verzeichnis nach dem Abbild hinaus: Auf Boards, auf denen die EC-Firmware zuerst kommt, gehören die Daten des PSP, der AMD-Microcode eingeschlossen, nicht zum Abbild. Nennt die [[term:flash-device-map|Flash Device Map]] die Region, umfasst die Zeile die Region in den Grenzen der Map. Der Header `PHCM` ist zu kurz, um ihn abseits eines Blockanfangs zu erkennen; ein Abbild mit diesem Header wird daher nur am Anfang eines Blocks oder einer Region gefunden.

Kein bekannter Header gibt die Länge eines Abbilds an. ByteRipper nimmt an, dass ein Abbild bis zu seinem letzten beschriebenen Byte vor dem nächsten reicht und eine Kopie so lang ist wie das Abbild, das sie wiederholt; die Größe im Namen ist diese Länge, auf 4 KB aufgerundet. Die Detailliste einer Abbild-Zeile nennt Hersteller, Kennung, beschriebene Länge und bei einer Kopie die Adresse des Originals.

Kann ByteRipper ein ITE-Abbild mit NDS32-Kern lesen, zeigt es dessen Bestandteile als Zeilen darunter: **Vektortabelle** – die Sprünge, die der Controller beim Reset und bei jedem Interrupt ausführt; **Signatur und Version**; **Code und Konstanten**; **Anfangswerte der Variablen**, die der Startcode in den RAM des Controllers kopiert; **Freier Platz** – die gelöschten Bytes hinter dem Abbild; in einer Auslesung des Controller-Chips außerdem **Laufzeitdaten des EC**, der Bereich, in den der Controller während des Betriebs schreibt. Lässt sich der Startcode nicht lesen, gilt das letzte beschriebene Byte als Ende des Abbilds, und die Anfangswerte werden nicht gesondert ausgewiesen.

! Die Kennung ist ein Text, den der Entwickler der Firmware in das Abbild geschrieben hat. Sie nennt den Controller, für den die Firmware erstellt wurde, und muss nicht mit dem Modell des tatsächlich auf dem Board bestückten Controllers übereinstimmen: Eine Firmware kann für mehrere kompatible Controller bestimmt sein, und die Version in der Kennung wird nicht immer gepflegt — mehrere Dumps enthalten `V0.00`. Welcher Controller bestückt ist, zeigt die Beschriftung auf seinem Gehäuse.

! Das sind Anzeichen und kein Beweis, und sie stammen aus einer einzelnen Quelle der Community, nicht aus einem Datenblatt. Ein Block ganz ohne Kennzeichen ist völlig normal. Geklärt wird das so, wie dieses Programm gebaut ist: durch den Vergleich mit einem bekannt guten Dump desselben Boards.

@see term:ec-region
@see topic:recipe-donor

@term serial-data
@name Seriennummern, MAC und Lizenzdaten
@short Boardspezifische Daten, die bei einer Reparatur erhalten bleiben müssen — und die Stellen, an denen sie gespeichert sind.

Ein sauberes Abbild vom Hersteller enthält weder die Seriennummer dieses Boards noch seine MAC-Adresse noch seine Windows-Lizenz. Sie aus dem alten Dump zu übernehmen ist oft die ganze Arbeit, und ein universelles Werkzeug dafür gibt es nicht: Es läuft auf den Vergleich zweier Abbilder hinaus, und dafür ist dieses Programm da.

Wo zu suchen ist:

- **[[term:nvram|NVRAM]]** — die meisten Einstellungen und viele Seriennummern.
- **[[term:padding|Füllung]] zwischen Strukturen.** Auf den meisten Intel-Notebooks von ASUS liegen Seriennummer, Windows-Schlüssel und einige Einstellungen im *zweiten* nicht leeren Füllblock der BIOS-Region.
- **`SMBiosFlashData`** — eine ASUS-Struktur mit der GUID `FD44820B-F1AB-41C0-AE4E-0C55556EB9BD`, die Seriendaten und MAC-Adresse enthält.
- **[[term:gbe-region|GbE-Region]]** — die MAC-Adresse auf Boards mit Intel-Netzwerkcontroller. Nicht jeder Hersteller legt sie dorthin.
- **[[term:slic|SLIC / MSDM]]** — die OEM-Windows-Lizenz.

@see topic:recipe-board-data
@see topic:recipe-donor

@term nvram
@name NVRAM
@short Wo die Firmware ihre Einstellungen zwischen zwei Starts ablegt: Setup-Optionen, Boot-Reihenfolge, Secure-Boot-Schlüssel.

NVRAM liegt in einem eigenen Bereich der BIOS-Region, in einem Format, das vom Firmware-Hersteller abhängt. ByteRipper liest die gängigen — [[term:vss|VSS/VSS2]], [[term:nvar|NVAR]] von AMI, [[term:dvar|DVAR]] von Dell, FTW, EVSA, FDC und einige herstellereigene — und führt die Variablen darin auf.

Zwei Eigenschaften des NVRAM sind festzuhalten: Fehlenden Inhalt legt die Firmware größtenteils neu an, und geschrieben wird er bei jeder Änderung von Einstellungen und nicht nur bei einem Firmware-Update.

Für jeden Speicher gibt die Detailliste an, wie weit er gefüllt ist. **Belegt** und **Freier Platz** nennen die beschriebenen und die noch gelöschten Bytes. Die Einträge werden in drei Gruppen gezählt: **Gültige Einträge** enthalten den aktuellen Wert einer Variablen; **Ersetzte Einträge** wurden durch einen späteren Eintrag derselben Variablen — mit demselben Namen und derselben GUID — abgelöst; **Gelöschte Einträge** gehören zu Variablen, die der Speicher nicht mehr enthält.

Die Firmware überschreibt eine Variable nicht an Ort und Stelle: Sie hängt einen neuen Eintrag an und kennzeichnet den bisherigen. Ist der freie Platz erschöpft, bereinigt sie den Speicher — sie kopiert die gültigen Einträge und löscht den Rest. Ein nahezu voller Speicher, der überwiegend aus ersetzten Einträgen besteht, steht daher kurz vor einer solchen Bereinigung. Wird sie unterbrochen, etwa durch einen Stromausfall auf einem Board, dessen Firmware diesen Fall nicht absichert, kann der Speicher beschädigt zurückbleiben.

Bis zu dieser Bereinigung enthält der Speicher also auch die früheren Werte einer Variablen. Die Detailliste eines VSS-, NVAR- oder DVAR-Eintrags zeigt sie unter **Verlauf der Variable**: jede Kopie derselben Variablen — mit demselben Namen und derselben GUID — in diesem Speicher, die älteste zuerst. Zu jeder Kopie stehen ihre Adresse, ihr Zustand — aktuell, ersetzt oder die Kopie, als die die Variable gelöscht wurde —, die Größe ihres Werts und das, was sie gegenüber der vorigen Kopie geändert hat: die neue Größe und die Offsets der abweichenden Bytes innerhalb des Werts. Der ausgewählte Eintrag ist mit ▸ markiert, und ein Klick auf die Adresse einer Kopie zeigt sie an. Der Baum zeigt eine Zeile je Variable, sofern ersetzte Einträge nicht eingeblendet sind ([[topic:tool-uefi|UEFI-Struktur]]). Ein ersetzter Eintrag, den der Baum wie UEFITool Invalid nennt, nennt seine Variable in der Zeile **Variable**. Eine Variable, die bei jedem Start geschrieben wird, liegt in Hunderten von Kopien vor; die Tabelle zeigt die letzten 40. Was ein geändertes Byte bedeutet, steht hier nicht: Der Speicher enthält Werte, nicht ihre Bedeutung.

Speicher mit Standardwerten, etwa die **Variable Defaults** von Insyde, werden einmalig beschrieben und sind in der Regel vollständig belegt; ein Defekt ist das nicht.

@see term:vss
@see topic:recipe-board-data

@term nvar
@name NVAR
@short Das NVRAM-Format der AMI-Aptio-Firmware. Eine Variable ist als Kette von Einträgen abgelegt; ihren aktuellen Wert enthält nur der letzte Eintrag der Kette.

Ein NVAR-Speicher besitzt keinen eigenen Header. Er belegt den Datenteil einer FFS-Datei oder einer Section vom Typ Raw und besteht aus lückenlos aufeinanderfolgenden Einträgen, die jeweils mit der Signatur `NVAR` beginnen. Auf die Einträge folgt freier Speicher; die letzten Bytes des Speichers bilden eine GUID-Tabelle, auf die sich die Einträge über einen Index beziehen.

Beim Ändern einer Variablen überschreibt die Firmware den vorhandenen Eintrag nicht. Sie setzt entweder das **Valid**-Bit des bisherigen Eintrags zurück und legt einen neuen an, oder sie verlängert eine Kette. In diesem Fall verbleiben Name und GUID im ersten Eintrag, dessen Feld **Next entry** auf einen späteren Eintrag verweist, der ausschließlich den neuen Wert enthält. Einer Variablen können daher mehrere Zeilen im Baum entsprechen, jede von einer der folgenden Arten:

- **Full** — die vollständige Variable in einem einzigen Eintrag.
- **Link** — ein Eintrag, dem in seiner Kette ein weiterer folgt. Sein Wert ist nicht mehr gültig.
- **Data** — der abschließende Eintrag einer Kette; er enthält den aktuellen Wert. ByteRipper versieht ihn mit dem Namen der Kette.
- **Invalid** — ein ersetzter Eintrag. Er verbleibt im Speicher, bis die Firmware den belegten Platz freigibt.
- **Invalid link** — ein Dateneintrag, dessen Kette sich auf keinen gültigen Eintrag zurückführen lässt.

Soll eine Variable in zwei Dumps verglichen werden, ist ihr Eintrag der Art **Data** oder **Full** maßgeblich, nicht der erste Eintrag, der den Namen trägt.

Im selben Format legt AMI die Standardwerte ab: in der Datei `StdDefaults` sowie in den Dateien für PEI- und BB-Defaults. Sie enthalten die Werte, die die Firmware beim Zurücksetzen der Einstellungen wiederherstellt, nicht die aktuell wirksamen Einstellungen.

Ein Eintrag mit erweitertem Header kann eine Prüfsumme enthalten. ByteRipper prüft sie und kennzeichnet den Eintrag, wenn sie nicht übereinstimmt.

Wie der Füllstand eines Speichers und die Zahl seiner ersetzten Einträge ermittelt werden, erläutert der Eintrag [[term:nvram|NVRAM]].

@see term:nvram
@see term:vss

@term dvar
@name DVAR-Speicher
@short Das NVRAM-Format von Dell: Variablen, die durch eine Nummer innerhalb eines Namensraums bezeichnet werden.

Dell-Firmware legt ihre eigenen Einstellungen in einem Speicher ab, der mit der Signatur `DVAR` beginnt — neben einem [[term:vss|VSS]]-Speicher oder an seiner Stelle. Jedes Feld nach der Signatur ist als Komplement gespeichert; ein Wert wird also durch Löschen von Bits geschrieben, so wie ein Flash-Chip programmiert wird.

Eine DVAR-Variable hat keinen eigenen Namen. Sie ist eine Nummer, die **Name ID**, innerhalb eines Namensraums, der durch eine GUID bezeichnet ist. Ein Eintrag, der einen Namensraum deklariert, enthält dessen GUID und die Nummer, unter der der Speicher ihn führt, die **Namespace ID**; alle übrigen Einträge verweisen über diese Nummer auf ihren Namensraum. Benennt keine Setup-Seite die Variable, benennt ByteRipper ihre Zeile nach der Name ID, etwa `0x40`; der Namensraum steht in der Detailliste. Nach einem Gleichheitszeichen nennt die Zeile den Wert der Variablen, gelesen als Little-Endian-Zahl: `SecureBoot = Nicht angehakt (0x0)`, wenn das Setup angibt, was der Wert bedeutet, sonst `0x40 = 0x1`. Bei einem Wert, der länger als acht Byte ist, steht stattdessen seine Größe: `0x2 (16 Byte)`.

Jeder Eintrag hat einen Zustand: Storing, Stored, Deleting oder Deleted. Nur ein Eintrag im Zustand Stored enthält den aktuellen Wert einer Variablen; die übrigen sind frühere Werte oder gelöschte Variablen, und der Baum nennt sie wie UEFITool Invalid. Ein Eintrag, der einen Namensraum deklariert, wird unabhängig von seinem Zustand als gültig angezeigt, weil die Deklaration weiter gilt; der Wert, den er enthält, wird wie jeder andere ersetzt. Auf einem der untersuchten Dumps folgen zwei Speicher aufeinander.

Wofür eine Name ID steht, veröffentlicht Dell nicht; die Setup-Seiten der Firmware selbst geben es jedoch an. Der Setup-Treiber verknüpft jede Frage, deren Wert in DVAR gespeichert wird, mit dem Namensraum und der Name ID, und ByteRipper liest diese Seiten aus dem Dump. Die Zeile zeigt dann das Schlüsselwort der Frage, etwa `AllowBiosDowngrade` — unter diesem Namen führen die Konfigurationswerkzeuge von Dell die Option. Die Detailliste nennt die Option so, wie die Seite sie formuliert (**Setup-Option**), die Seite selbst (**Setup-Seite**), die Bedeutung des gespeicherten Werts (**Wert im Setup**: angehakt oder nicht oder der gewählte Listeneintrag) und den Hilfetext der Seite (**Setup-Hilfe**). Da die Seiten in einem komprimierten Volume liegen, erscheinen die Namen einige Sekunden nach dem Öffnen des Dumps. Variablen, nach denen keine Seite fragt — Zähler, Zeitstempel, Protokolle —, behalten Namensraum und Nummer. Lassen sich die komprimierten Volumes eines Dumps nicht entpacken, gibt es ebenfalls keine Namen. Die Texte sind das Englisch der Firmware in der kompilierten Form; eine Zeile, die die Firmware erst zur Laufzeit füllt, erscheint als der im Treiber hinterlegte Platzhalter.

Wie voll ein Speicher ist und welche früheren Werte eine Variable hatte, ist unter [[term:nvram|NVRAM]] erklärt.

@see term:nvram
@see term:vss

@term vss
@name VSS / VSS2
@short Das häufigste NVRAM-Format: ein Speicher benannter Variablen.

Jeder Eintrag ist eine Variable mit Namen (`BootOrder`, `PK`, `Setup`), Hersteller-GUID und Wert. ByteRipper benennt die Zeile nach dem Variablennamen statt nach der GUID: viele Variablen teilen sich eine Hersteller-GUID.

Nach einem Gleichheitszeichen nennt die Zeile den Wert der Variablen, gelesen nach seinem Typ: `BootOrder = 0003, 2001`, `Lang = "eng"`, `Timeout = 5`, `Boot0001 = Windows Boot Manager`, `ConOut = PciRoot(0x0)/Pci(0x2,0x0)`. Eine Zahl steht dezimal und, wo sich beide Schreibweisen unterscheiden, zusätzlich hexadezimal: `300 (0x12C)`. Text steht in Anführungszeichen. Ein Wert bis zu acht Byte, der sich auf keine dieser Arten lesen lässt, steht als seine Bytes, `WRDD = 00 50 41`; ein längerer mit seiner Größe, `Setup (1686 Byte)`. Ein Wert, der nicht in die Zeile passt, wird mit Auslassungspunkten abgeschnitten. Eine Zeile Invalid nennt keinen Wert.

Der Kopf eines VSS-Eintrags gibt den Typ seines Werts nicht an. Der Typ wird daher wie folgt bestimmt:

- Die UEFI-Spezifikation legt eine Reihe von Variablen nach Name und GUID fest; diese werden so gelesen, wie sie es vorgibt. `BootOrder` und `DriverOrder` sind Listen von Booteintragsnummern; `Boot####` ist ein Booteintrag mit Beschreibung, Gerätepfad und optionalen Daten; `Lang` und `PlatformLang` sind ASCII-Text; `ConIn`, `ConOut` und `ErrOut` sind Gerätepfade; `PK`, `KEK`, `db` und `dbx` sind Signaturdatenbanken; `Timeout`, `SecureBoot` und `SetupMode` sind Zahlen. Eine gleichnamige Variable mit der GUID eines anderen Herstellers wird ebenso gelesen, und die Detailliste weist darauf hin.
- Das Attribut HwErrorRecord kennzeichnet einen Eintrag über einen Hardwarefehler.
- Alle übrigen Werte werden aus ihren Bytes gelesen: als Signaturdatenbank oder Gerätepfad, wenn die Bytes einen solchen vollständig bilden, als Text, wenn es druckbare Zeichen sind, und als Zahl, wenn der Wert 1, 2, 4 oder 8 Byte lang ist. Diese Lesart ist eine Vermutung. Ein Wert von vier Byte wird als Zahl angezeigt, auch wenn die Firmware ihn als vier einzelne Bytes verwendet, und ein kurzer Wert, dessen Bytes zufällig druckbar sind, wird als Zahl und nicht als Text angezeigt, sofern ihm keine abschließende Null folgt.

Die Detailliste nennt die Felder des Kopfes, die von der Form des Eintrags abhängen. Jede Form hat **State** und **Attributes**. Die Standardform und die authentifizierte Form geben **Name size** und **Data size** an; eine authentifizierte Variable ergänzt **Monotonic count**, **Timestamp** und **Public key index**, eine Apple-Variable eine **Data CRC32**, die ByteRipper gegen den Wert prüft. Die ältere Form von Intel gibt statt der beiden Größen eine **Total size** an. **Wert** nennt anschließend den vollständigen Wert: Text und Gerätepfade ganz, einen als Bytes gelesenen Wert bis zu seinen ersten 256 Bytes. **Gelesen als** gibt den Typ an und wodurch er bestimmt ist. Bei einem Booteintrag nennt die Liste außerdem den **Gerätepfad**, die Attribute des Eintrags und die Größe unter **Optionale Daten**. Bei einer Signaturdatenbank führt die Tabelle **Signaturen** jedes Zertifikat mit seinem Antragsteller auf, dem Namen, auf den es ausgestellt ist, und zählt die Hashes. Ein Plattformschlüssel mit einem Antragsteller wie `DO NOT TRUST - AMI Test PK` zeigt, dass die Platine mit dem Testschlüssel des Firmware-Herstellers ausgeliefert wurde und nicht mit dem Schlüssel ihres Herstellers.

Was die Felder einer großen Struktur wie `Setup` bedeuten, wird hier nicht angegeben: Das legen die Setup-Seiten der Firmware fest, und für VSS-Variablen liest ByteRipper diese Seiten nicht.

Im selben Bereich finden sich verwandte Speicher: **FTW** (der Eintrag eines fehlertoleranten Schreibvorgangs — das Journal, das ein Variablen-Update gegen einen Stromausfall absichert), **EVSA**, **FDC**, **CMDB** und herstellereigene Flash-Maps. Das sind die Lösungen verschiedener Hersteller für dieselbe Aufgabe.

Insyde-Firmware legt auch ihre Standardwerte in VSS-Speichern ab, allerdings außerhalb aller Firmware-Volumes: als Folge von Speichern in dem Bereich, den die Flash Device Map als **Variable Defaults** ausweist. ByteRipper ermittelt ihre Lage anhand dieser Tabelle. Sie enthalten die Werte, die die Firmware beim Zurücksetzen der Einstellungen wiederherstellt, nicht die aktuell wirksamen Einstellungen.

Wie der Füllstand eines Speichers und die Zahl seiner ersetzten Einträge ermittelt werden, erläutert der Eintrag [[term:nvram|NVRAM]].

@see term:nvram

@term dmi
@name DMI (Desktop Management Interface)
@short Die standardisierten Angaben, die eine Maschine über sich selbst meldet — Seriennummer, UUID, Modell — und der Teil des Abbilds, in dem sie stehen.

DMI ist ein DMTF-Standard, und in der Praxis meinen „DMI“ und „SMBIOS“ dasselbe: die Tabellen, die die Firmware veröffentlicht, damit ein Betriebssystem feststellen kann, auf welcher Maschine es läuft. `dmidecode` unter Linux liest genau diese.

Dort liegt die Identität der Platine selbst: die Seriennummern von System und Baseboard, die Maschinen-UUID, die Inventarnummer, der Modellname. All das wird im Werk geschrieben und nicht berechnet. Eine Platine mit leeren Feldern verliert Garantieabfrage, Lizenzaktivierung und Verwaltungswerkzeuge.

Verlorene Felder sind nicht immer endgültig verloren. Einige Hersteller — darunter HP und Acer — liefern Service-Werkzeuge, die die Identität neu schreiben; Seriennummer und der Rest werden vom Aufkleber am Gehäuse oder auf der Platine übernommen. Wo es ein solches Werkzeug nicht gibt, bleibt die Übernahme aus dem alten Dump.

Wo diese Felder im Abbild stehen, ist nicht standardisiert. Jeder Hersteller speichert sie an einer selbst gewählten Stelle, und die Aufteilung ändert sich von Generation zu Generation; im Allgemeinen läuft das Übertragen deshalb auf den Vergleich zweier Abbilder hinaus.

Sieben Aufteilungen sind die Ausnahmen, die das Programm lesen kann. Die Firmware Lenovo InsydeH2O speichert diese Felder in einem eigenen, kodierten Speicher, den [[term:lenv|LENV]]-Blöcken ([[topic:lenovo-dmi|Lenovo DMI]]). ASUS-Notebooks mit AMI-Firmware speichern sie in einem [[term:gpnv|GPNV]]-Speicher. Acer speichert sie in einem 8-KiB-Block im [[term:padding|Padding]] der BIOS-Region, dem Bereich [[term:acer-dmi|Acer DMI]]. HP speichert sie in NVRAM-Variablen des Hauptspeichers [[term:vss|VSS2]], siehe [[term:hp-dmi|HP DMI]]. Apple speichert sie im SysF-Speicher des NVRAM, siehe [[term:apple-dmi|Apple DMI]]. Panasonic speichert sie in einem Bereich mit einem Verzeichnis von Datensätzen im Padding der BIOS-Region, siehe [[term:panasonic-dmi|Panasonic DMI]]. Die InsydeH2O-Firmware anderer Hersteller — darunter Huawei, Acer und Schenker — speichert sie als Datensätze, die ihre SMBIOS-Tabellen überschreiben, im Speicher `$DMI`, siehe [[term:insyde-dmi|Insyde DMI]]. Jede Aufteilung wurde aus den Dumps der Maschinen erschlossen, die sie verwenden; veröffentlicht ist keine davon.

Im Baum von **Werkzeuge ▸ UEFI-Struktur** erscheint dieser Speicher als ein Knoten, **Lenovo DMI**, gleich wo er im Abbild liegt: anstelle der drei Regionen, die die Insyde-Flash-Device-Map als „Unknown“ deklariert, oder innerhalb von Padding, wenn es keine Map gibt. Seine Beschreibung nennt den Block, den die Firmware liest, und führt dessen Einträge dekodiert auf, darunter Seriennummer und UUID; ein Klick auf einen Eintrag öffnet seinen Knoten. Unter dem Knoten liegen das Änderungsprotokoll und beide Blöcke, jeder Eintrag mit seinem Wert neben dem Namen.

@see term:serial-data
@see term:lenv
@see term:gpnv
@see term:acer-dmi
@see term:hp-dmi
@see term:apple-dmi
@see term:panasonic-dmi
@see term:insyde-dmi
@see topic:recipe-board-data

@term acer-dmi
@name Acer DMI
@short Der Block, in dem die Acer-Firmware die im Werk geschriebenen Angaben zur Maschine speichert: System-Seriennummer, Platine-Seriennummer, UUID, Modell — im Padding der BIOS-Region.

Die Acer-Firmware speichert die Identität der Maschine in einem 8-KiB-Block im [[term:padding|Padding]] der BIOS-Region: die System-Seriennummer, die Platine-Seriennummer, die Maschinen-UUID, das Modell und den Produktnamen. Eine feste Adresse gibt es nicht: der Block liegt nicht im PDR, ist nirgends deklariert, und auf den vorliegenden Notebooks steht er bei jedem Modell an anderer Stelle.

Das [[topic:tool-uefi|UEFI-Werkzeug]] findet ihn am Inhalt: die Signatur `06 FF FF FF 41 63 65 72` an einem festen Offset im Block — die Konstante `06`, drei gelöschte Bytes, `Acer` — und die Form des Blocks: eine 22-stellige Seriennummer, die mit `N` beginnt, eine 22-stellige Platine-Seriennummer, die mit `NB` beginnt, und im Rest des Blocks nur gelöschte Bytes. Wo dies alles stimmt, zeigt der Baum den Block als Zeile **Acer DMI** mit der Seriennummer neben dem Namen und darunter eine Zeile je Feld des Blocks, den Wert neben dem Namen des Feldes; ein Klick auf die Zeile eines Feldes umrandet seine Bytes im Dump; wo der Block gelöscht ist, gibt es nichts mehr zu finden, und die Zeile erscheint nicht.

Die Details führen die Identitätsfelder unter **Einträge** in der Reihenfolge auf, in der sie im Block stehen, jedes als Verweis auf seine Zeile: die System-Seriennummer, die Platine-Seriennummer, die UUID, das Modell und, wo geschrieben, die Inventarnummer, der Produktname und der Fertigungscode. Über der Tabelle steht, was die Integritätsprüfungen in den Feldern gefunden haben: Seriennummer und Platine-Seriennummer, die dem Werksmuster nicht mehr entsprechen — die Werksnummern des Systems haben `00` an Offset 7 und `3400` am Ende, die der Platinen `1100` an Offset 5 —, eine UUID, die keine Version 1 ist oder deren Varianten-Bit nicht gesetzt ist. Der Block enthält auch eine Kopie der letzten sechs Bytes der UUID; wo die Kopie nicht mehr mit der UUID übereinstimmt, ist sie veraltet — die UUID wurde nach der Kopie geschrieben. Der Block enthält keine Prüfsummen, deshalb lässt eine Änderung keine fehlerhafte Prüfsumme zurück, die auf den Block wies; was die Prüfungen melden, ist alles, was sich dem Abbild über die Änderung entnehmen lässt.

Acer hat den Aufbau nicht veröffentlicht; er wurde aus den Dumps der vorliegenden Acer-Notebooks erschlossen. Es ist eine Methode der Acer-Firmware, nicht von DMI: andere Hersteller legen dieselben Felder anderswo ab, und was das Programm davon liest, steht unter [[term:dmi|DMI]]. Um den Bereich in einen anderen Dump zu übernehmen, kopiert man den ganzen Block an dieselbe Adresse.

@see term:dmi
@see term:padding

@term panasonic-dmi
@name Panasonic DMI
@short Der Bereich, in dem die Firmware eines Panasonic Toughbook oder Let's note die im Werk geschriebenen Angaben zur Maschine speichert — Inventarnummer, eine Seriennummer, den Windows-Produktschlüssel — im Padding der BIOS-Region.

Die Firmware eines Panasonic Toughbook speichert die Identität der Maschine in einem eigenen Bereich im [[term:padding|Padding]] der BIOS-Region. Für UEFITool und jeden anderen UEFI-Parser ist er nicht leeres Padding: der Bereich ist nirgends deklariert, und keine UEFI-Struktur verweist auf ihn.

Der Bereich beginnt mit einem Kopf: `MEI_` und das Modell, zum Beispiel `MEI_FZ55-2` (MEI steht für Matsushita Electric Industrial), ein Modellcode wie `FZ55FZ-52M4` und eine zweite Signatur, `MEI___CF`. Ab `+0x80` folgt ein Verzeichnis: seine Länge in 8-Byte-Einheiten, seine Prüfsumme und dann für jeden Datensatz seine ID und seine Adresse. Die Adresse ist so angegeben, wie der Prozessor den Flash-Speicher sieht — bei einem 32-MB-Chip der Offset in der Datei plus `0xFE000000`, bei einem 8-MB-Chip plus `0xFF800000`. Jeder Datensatz beginnt mit seiner Länge einschließlich Kopf und einem Prüfsummenbyte: in einigen Datensätzen mit einer 16-Bit-Länge, in den übrigen mit einer 32-Bit-Länge, nach dem Prüfsummenbyte gefolgt von drei Bytes unbekannter Bedeutung. Die Datensätze liegen an den Adressen, die das Verzeichnis angibt, lückenlos hintereinander oder mit Abstand.

Alle Teile des Bereichs sind durch dieselbe 8-Bit-Prüfsumme geschützt: die ersten `0x80` Bytes des Kopfes, das Verzeichnis und jeder Datensatz ergeben in der Summe null modulo 256. Eine Seriennummer oder ein Schlüssel, im Hex-Editor geändert, ohne das Prüfsummenbyte des Datensatzes anzupassen, hinterlässt deshalb einen Datensatz mit falscher Prüfsumme, den die Firmware zurückweisen kann.

Das [[topic:tool-uefi|UEFI-Werkzeug]] findet den Bereich am Inhalt: `MEI_` an einer 4-KB-Grenze und ein Verzeichnis, dessen Datensätze an den angegebenen Adressen liegen und jeweils spätestens dort enden, wo der nächste beginnt. Eine falsche Prüfsumme verbirgt den Bereich nicht. Wo er gefunden wird, zeigt der Baum ihn als Zeile **Panasonic DMI** mit Modell und Seriennummer neben dem Namen; darunter das Modell, den Modellcode und eine Zeile je Datensatz, unter einem Datensatz bekannten Inhalts eine Zeile für seinen Wert. Die Details nennen die Prüfsumme des Verzeichnisses und jeden Teil mit falscher Summe, führen die Werte unter **Einträge** und die Datensätze unter **Verzeichnis** auf, jeden mit ID, Adresse, Länge, Prüfsumme und, wo bekannt, seinem Inhalt; ein Klick auf eine Zeile einer der beiden Tabellen öffnet den zugehörigen Knoten im Baum. Die Details eines Datensatzes nennen seine Prüfsumme und, wo sie nicht stimmt, den Wert des Bytes, mit dem sie stimmen würde.

Drei Datensätze sind verstanden: `0x02` enthält die Inventarnummer, `0x03` eine Seriennummer — ob die der Platine oder die der Maschine, ist nicht bekannt — und `0x16` den Windows-Produktschlüssel, auf den Modellen, die einen haben. Was die übrigen Datensätze enthalten, ist nicht bekannt, und die Details bezeichnen sie als unbekannt. Eine Kopie der ersten `0x80` Bytes des Kopfes speichert die Firmware außerdem in der NVRAM-Variable `MiscTableBackup`.

Panasonic hat den Aufbau nicht veröffentlicht, und eine öffentliche Beschreibung wurde nicht gefunden. Er wurde aus den Dumps von vier Maschinen erschlossen: Toughbook FZ-55 mk2, CF-53 mk1, FZ-G1 mk3 und Let's note CF-AX2. Andere Modelle und Generationen können abweichen. Der Bereich gehört zur jeweiligen Maschine: wird ein sauberes BIOS oder das einer anderen Maschine auf den Chip geschrieben, ist der Bereich aus dem alten Dump zu übernehmen — vollständig und an dieselbe Adresse —, sonst gehen Seriennummer und Windows-Lizenz verloren.

@see term:dmi
@see term:padding

@term insyde-dmi
@name Insyde DMI
@short Der Speicher, in dem eine InsydeH2O-Firmware die Werte speichert, die ihre eigenen SMBIOS-Tabellen überschreiben — Seriennummern, UUID, Modell —, in dem Bereich, den die Flash Device Map SMBIOS Update nennt.

Eine InsydeH2O-Firmware baut ihre [[term:dmi|SMBIOS]]-Tabellen aus Werten, die im BIOS selbst hinterlegt sind, und aus einem Speicher von Werten, die diese überschreiben: dem Speicher `$DMI`. Ein DMI-Werkzeug schreibt die Seriennummern, die UUID und das Modell der Maschine im Werk dorthin und nach einem Platinentausch erneut. Der Speicher liegt im [[term:padding|Padding]] der BIOS-Region, in dem Bereich, den die [[term:flash-device-map|Flash Device Map]] von Insyde **SMBIOS Update** nennt.

Der Speicher beginnt mit der Signatur `$DMI`. Darauf folgen lückenlos Datensätze aus einem Kopf von fünf Bytes und einem Wert. Der Kopf enthält den Typ der SMBIOS-Struktur (1 das System, 2 die Hauptplatine, 3 das Gehäuse, 11 die OEM-Zeichenketten), den Offset des Feldes in dieser Struktur, ein Statusbyte und die Länge des Datensatzes einschließlich Kopf. Der Wert ist eine Zeichenkette ohne abschließende Null, bei der UUID deren 16 Bytes in SMBIOS-Reihenfolge. Nach dem letzten Datensatz ist der Speicher mit `FF` gefüllt. Eine Prüfsumme hat er nicht.

Der Speicher ist ein Protokoll. Im Flash-Speicher lässt sich ein Bit ohne Löschen von 1 auf 0 setzen, aber nicht zurück; ein Wert wird daher nie an Ort und Stelle überschrieben. Das DMI-Werkzeug hängt einen neuen Datensatz an, dessen Statusbyte `FF` bleibt, und setzt das Statusbyte des ersetzten Datensatzes auf `00`. Gültig ist für ein Feld also der Datensatz mit `FF`; die vorangehenden mit `00` sind Verlauf. Das Werkzeug schreibt bei jedem Lauf alle Felder neu, weshalb die meisten Felder als Paar vorliegen, ein ersetzter und der gültige Datensatz, oft mit gleichem Wert. Auf allen untersuchten Platinen hat jedes Feld genau einen Datensatz mit `FF`, und dieser ist der letzte des Feldes. Das Programm nimmt den Wert aus diesem Datensatz; dass die Firmware ebenso verfährt, folgt aus dem Aufbau des Protokolls, ist aber nicht an den Tabellen einer laufenden Maschine geprüft. Hat ein Feld keinen Datensatz mit `FF` oder mehrere, nimmt das Programm den letzten, und die Details nennen das Feld.

Das [[topic:tool-uefi|UEFI-Werkzeug]] findet den Speicher an seinem Inhalt: `$DMI` an einer 4-KB-Grenze, aufeinanderfolgende Datensätze und `FF` bis 4 KB hinter der Signatur. Der Baum zeigt ihn als Zeile **Insyde DMI** mit dem Produktnamen und der Seriennummer des Systems neben dem Namen; darunter eine Zeile je Datensatz mit dem Feld und seinem Wert, etwa `Platinenversion = M1050`; ist das Feld nicht bekannt, nennt die Zeile stattdessen Strukturtyp und Offset. Die Details eines Datensatzes geben Strukturtyp, Offset in der Struktur, Statusbyte, ob der Datensatz gültig oder ersetzt ist, Länge und Wert an. Die Details des Speichers listen den gültigen Wert jedes Feldes unter **Einträge** und alle Datensätze unter **Datensätze**: Typ, Offset in der Struktur, Status, Feld und Wert. Ein Klick auf eine Zeile einer der beiden Tabellen öffnet die zugehörige Zeile im Baum.

Auf vielen Platinen ist der Speicher leer: die Signatur, danach `FF`. Dann wird nichts über die eingebauten Tabellen geschrieben, und die Zeile lautet **Insyde DMI · leer**. Lenovo speichert die Angaben der Maschine in den [[term:lenv|LENV]]-Blöcken; der leere Speicher `$DMI` wird dort ebenfalls gezeigt, **DMI-Bereich zeigen** führt aber zum LENV-Speicher.

Insyde hat den Aufbau nicht veröffentlicht. Er wurde aus Dumps zweier Huawei-Platinen, eines Acer Swift SF314-57 und eines Schenker Slim15 erschlossen, und die Hersteller schreiben unterschiedliche Felder: die Huawei-Platinen die Seriennummern, die UUID, die SKU und eine OEM-Zeichenkette, das Schenker nur den Hersteller, den Produktnamen und die UUID. Wird ein sauberes BIOS oder das einer anderen Maschine auf den Chip geschrieben, ist der Speicher aus dem alten Dump zu übernehmen — vollständig und an dieselbe Adresse —, sonst verliert die Maschine ihre Seriennummern und die UUID.

@see term:dmi
@see term:padding
@see term:flash-device-map

@term hp-dmi
@name HP DMI
@short Die NVRAM-Variablen, in denen die HP-Firmware die im Werk geschriebenen Angaben zur Maschine speichert — Seriennummer, SKU, Modell, UUID, Build ID, Feature Byte. Genau diese Werte zeigt und schreibt das HP BIOS Configuration Utility (BCU).

Einen eigenen Block für die Identität der Maschine hat HP nicht: Sie liegt in Variablen des Hauptspeichers [[term:vss|VSS2]] im [[term:nvram|NVRAM]]. Es sind dieselben Werte, die das HP BIOS Configuration Utility (BCU) und das BIOS-Setup anzeigen:

- `HP_MUD` (GUID `20AB3EB1-3C8F-4A4C-B87E-372426066D97`, 430 Byte): Seriennummer, SKU, Produktfamilie, CT-Nummer, Produktname und UUID, jedes Feld ein UTF-16-Text fester Länge.
- `BuildId` unter derselben GUID: die Build ID, zum Beispiel `24WWROBZ602#SABD#DABD`.
- `FactoryConfig` unter derselben GUID: das Feature Byte, eine Folge zweistelliger Codes, die mit einem Punkt und einem zweistelligen Prüfteil endet, zum Beispiel `…rbs4.TR`. Es beschreibt die Ausstattung der Maschine, und die Service-Werkzeuge von HP setzen es korrekt voraus.
- `HP_TAGS` (GUID `FB3B9ECE-4ABA-4933-B49D-B4D67D892351`): die Inventarnummer (Asset Tracking Number) im ersten Feld. Der Rest der Variablen war auf allen untersuchten Platinen leer und wird nicht gelesen; was er enthält, ist unbekannt.

Unter derselben GUID liegt außerdem `FactoryConfigFlags`; ihre Bedeutung ist unbekannt.

Das [[topic:tool-uefi|UEFI-Werkzeug]] zeigt den Eintrag `HP_MUD` als Knoten **HP_MUD** mit der Seriennummer neben dem Namen, und das Abzeichen **DMI** führt zu ihm. Unter dem Knoten zeigt der Baum eine Zeile je Feld, den Wert neben dem Namen. Die Beschreibung führt die Felder unter **Einträge** in der Reihenfolge des BCU auf, danach die Werte der drei Variablen daneben; ein Klick auf einen Wert öffnet die Zeile des Feldes oder den Eintrag der Variablen und umrandet seine Bytes im Dump. Weicht die Inventarnummer von der Seriennummer ab, vermerkt die Beschreibung das: HP trägt dort standardmäßig die Seriennummer ein, ein anderer Wert wurde also vom Besitzer gesetzt oder kam mit dem Speicher von einem anderen Gerät.

Auf den meisten untersuchten HP-Platinen markiert der Speicher alle Kopien von `HP_MUD`, `BuildId` und `FactoryConfig` als gelöscht und enthält keine gültige, obwohl die Kopien selbst vollständig sind. UEFITool zeigt einen solchen Eintrag als Invalid; ByteRipper liest ihn trotzdem, zeigt ihn als **HP_MUD** und vermerkt in der Beschreibung, dass die Kopie als gelöscht markiert ist. Woher die Firmware einer solchen Platine die Identität im Betrieb nimmt, zeigt der Dump nicht: Ob sie die markierte Kopie liest oder eine andere außerhalb des BIOS-Chips verwendet, ist unbekannt.

HP hat die Aufteilung nicht veröffentlicht; sie wurde aus Dumps von HP EliteBooks der Jahre 2023–2025 mit AMD- und Intel-Prozessoren erschlossen. Ein `HP_MUD` anderer Größe ist eine noch nicht untersuchte Aufteilung, und das Programm liest es nicht. Um einer Platine ihre Identität zurückzugeben, schreiben die Service-Werkzeuge von HP diese Werte neu vom Aufkleber am Gehäuse.

@see term:dmi
@see term:vss

@term apple-dmi
@name Apple DMI
@short Die Seriennummer, der Konfigurationscode und die Bestellnummer des Mac, die die Firmware von Apple im SysF-Speicher des NVRAM speichert, und daneben die Seriennummer der Platine selbst.

Die Firmware von Apple speichert die Identität der Maschine nicht in einem eigenen Block, sondern im SysF-Speicher, dem `Fsys`-Speicher des [[term:nvram|NVRAM]]. Seine Variablen sind:

- `ssn`: die Seriennummer des Systems, 12 Zeichen (beim untersuchten MacBook Pro von 2010 11), dieselbe, die auf dem Gehäuse steht, zum Beispiel `C02QMDJVG940`.
- `hwc`: der Konfigurationscode, das Ende der Seriennummer — vier Zeichen, bei der 11-stelligen drei —, zum Beispiel `G940`. Mit ihm bestimmen Prüfdienste das Modell.
- `son`: die Bestellnummer (Sales Order Number); in den untersuchten Dumps stand dort die Bestellnummer des Modells, zum Beispiel `MJVE2D/`. Was Apple genau darunter versteht, ist nicht veröffentlicht; das Programm zeigt den Wert so, wie der Speicher ihn enthält.

Die Seriennummer der Platine selbst, die MLB, ist keine Variable dieses Speichers. Sie ist Teil der Namen der Kalibrierungsvariablen neben den dreien: Jede heißt nach der MLB und einem Suffix, zum Beispiel `C02542600KXG91TANMAC-1`, und das Programm liest die MLB aus den 17 Zeichen, die mindestens zwei solcher Namen gemeinsam haben. Gegen die MLB prüfen die Aktivierung der Maschine und die Prüfdienste von Apple.

Das [[topic:tool-uefi|UEFI-Werkzeug]] zeigt den Speicher als Zeile **Apple SysF store**, die Seriennummer steht neben dem Namen; die Schaltfläche **DMI** führt dorthin. Die Details des Knotens führen die vier Werte unter **Einträge** auf, jeden als Verweis auf die Variable, aus der er gelesen ist — `ssn`, `hwc`, `son` und für die MLB die erste nach ihr benannte Kalibrierungsvariable —; die Zeilen von `ssn`, `hwc` und `son` zeigen den Wert neben dem Namen. Über der Tabelle steht, was ein Techniker wissen sollte, ehe er sich auf die Werte verlässt: Der Konfigurationscode bildet nicht das Ende der Seriennummer, wie es bei einem original Mac der Fall ist — so sieht eine Platzhalter-Seriennummer wie `123456789012` aus; die Seriennummer und die der Platine beginnen verschieden, obwohl beide mit dem Code des Werks beginnen; oder der Speicher markiert die Seriennummer als ungültig und enthält keine gültige Kopie.

In den untersuchten MacBook Pro von 2010 und 2011 enthält der Speicher die Seriennummer, den Code und die Bestellnummer (`MC371D/A`), aber keine Kalibrierungsvariablen; die Details zeigen dort deshalb keine MLB.

Apple hat die Aufteilung nicht veröffentlicht; sie wurde aus vier Mac-Dumps erschlossen — einem MacBook Air, einem MacBook Pro 13 und zwei MacBook Pro 15 —, mehr wird nicht behauptet. Ein Speicher, der kein `Fsys`-Speicher ist, etwa der Diag-Speicher, wird nicht gelesen.

@see term:dmi
@see term:nvram

@term lenv
@name LENV-Block
@short Eine der beiden Kopien des Lenovo-Identitätsspeichers: Seriennummer, UUID, Maschinentyp und Modell sowie Windows-Schlüssel, kodiert.

Die Firmware Lenovo InsydeH2O legt die [[term:dmi|DMI]]-Daten eines Geräts in zwei Blöcken zu 4 KiB mit der Signatur `LENV` ab. Jeder Block beginnt mit einem unkodierten Kopf von 16 Bytes: Signatur, **Generation**, Zahl der Einträge, Zugriffsflag, **XOR-Schlüssel** und **Prüfsumme**. Alle Bytes nach dem Kopf sind mit dem Schlüssel per XOR verknüpft; eine Suche nach der Seriennummer im Dump bleibt deshalb ergebnislos.

Auf den Kopf folgen lückenlos die Einträge. Jeder gehört zu einem Namensraum von 14 Bytes, hat einen Typ von 2 Bytes und enthält eine Größe, Merkmale und den Wert. Alle SMBIOS-Felder teilen sich einen Namensraum.

Die Prüfsumme ist die Summe der Bytes nach dem Kopf in ihrer gespeicherten, also kodierten Form, auf 16 Bit gekürzt. Die Firmware liest den Block mit der höheren Generation; einen Block mit Generation 0 übergeht sie. Haben beide Blöcke Generation 0 und steht nach dem Kopf nichts, ist der Speicher gelöscht.

Die Länge eines Werts lässt sich an Ort und Stelle nicht ändern: Die Firmware baut die SMBIOS-Tabellen aus diesen Einträgen zum Teil über feste Offsets auf.

@see term:ldbg
@see topic:lenovo-dmi

@term ldbg
@name LDBG-Änderungsprotokoll
@short Das Protokoll, in dem Lenovo jeden Schreibvorgang in den LENV-Identitätsspeicher festhält: wann, was und wie viele Bytes.

Der 8 KiB große Bereich mit der Signatur `LDBG` steht vor den beiden [[term:lenv|LENV]]-Blöcken. Sein Kopf enthält den **Schreib-Offset**, an dem die Firmware das nächste Ereignis anfügt; die Ereignisse selbst sind mit demselben Schlüssel wie die Blöcke per XOR verknüpft.

Ein Ereignis umfasst 32 Bytes: Datum und Uhrzeit aus der Echtzeituhr, den Vorgang (Schreiben, Schützen oder Schutz aufheben), den betroffenen Eintrag und die Zahl der geschriebenen Bytes. Werte enthält das Protokoll nicht. Es zeigt aber, wann Seriennummer oder Windows-Schlüssel zuletzt geschrieben wurden, und unterscheidet so einen Eintrag aus dem Werk von einem späteren. Ein Schreib-Offset von `FFFFFFFF` bedeutet, dass das Protokoll gelöscht ist.

@see term:lenv
@see topic:lenovo-dmi

@term slic
@name SLIC / MSDM
@short OEM-Lizenzdaten von Windows, in der Firmware abgelegt.

Eine ACPI-Tabelle, die die Firmware veröffentlicht, damit ein vorinstalliertes Windows ohne Schlüssel aktiviert. Auf älteren Maschinen ist das SLIC, auf neueren MSDM. Die Daten hängen an Platine und Lizenz: mit denen eines Spenders überschrieben, aktiviert die Maschine unter Umständen nicht mehr.

@see topic:recipe-board-data

@term capsule
@name Capsule
@short Eine Update-Datei in einer Hülle, kein rohes Chip-Abbild.

Ein beim Hersteller geladenes Firmware-Update ist oft eine Capsule: das Image plus ein Header, der angibt, was womit aktualisiert wird. ByteRipper liest durch die Hülle hindurch und zeigt, was darin enthalten ist.

Öffnet sich eine Datei als Capsule, denken Sie daran: das ist ein **Update**, kein Dump, und es muss nicht jede Region enthalten, die der Chip hat.

@term microcode
@name Microcode-Update
@short Ein Patch für den Prozessor selbst, geladen vor jedem Firmware-Code.

Intel legt Microcode-Updates in das Firmware-Image. Der Prozessor lädt sehr früh im Start das zu seiner Signatur passende — über die [[term:fit|FIT]].

Jedes Update enthält in seinem Header die CPU-Signatur, eine Revisionsnummer und ein Datum; danach benennt ByteRipper sie.

Auch AMD legt Microcode im Firmware-Image ab, jedoch ohne FIT: Auf den vorliegenden AMD-Platinen liegt jedes Update in dem Bereich, dessen Aufbau nur die Verzeichnisse des PSP beschreiben und der sich als [[term:padding|Padding]] liest. Das Werkzeug liest diese Verzeichnisse ([[term:amd-psp|AMD-PSP-Verzeichnisse]]): Jedes Update, das sie aufführen, ist eine Zeile `MICROCODE_PATCH`, ab Zen 4 mit einem eigenen Header von 0x100 Bytes vor dem Update. Der Header eines AMD-Updates hat keine Signatur; das Werkzeug erkennt ihn daher wie UEFITool daran, dass jedes Feld einen Wert enthält, den AMD schreibt — ein Datum, eine Loader-Version, die Hersteller-ID von AMD oder keine —, und zeigt das Update als Zeile innerhalb des Paddings, benannt nach CPUID und Revision, etwa `AMD microcode A50F00, revision A50000F`. Die Länge des Updates nennt der Header nicht; sie ergibt sich aus der Prozessorfamilie, und ein Update einer Familie, die das Werkzeug nicht kennt, wird nicht erkannt.

@see term:fit
@see term:amd-psp
@see topic:recipe-microcode

@term fit
@name FIT (Firmware Interface Table)
@short Eine Tabelle dessen, was der Prozessor laden muss, bevor er BIOS-Code ausführt.

Die FIT wird über einen Zeiger an einer festen Adresse nahe der oberen Flash-Grenze gefunden. Ihre Einträge zeigen — mit absoluten Adressen — auf [[term:microcode|Microcode-Updates]], ACMs, Boot-Guard-Manifeste und Policy-Einträge.

Weil die Adressen absolut sind, darf sich nichts bewegen, worauf eine FIT zeigt. Ein FIT-Eintrag, der in gelöschten Flash zeigt, ist eine Platine, die gar nicht erst startet.

Die Strukturen, auf die eine FIT zeigt, liegen in der Regel innerhalb eines Volumes; manche Hersteller legen sie jedoch außerhalb aller Volumes ab — im Padding oder im Datenteil einer [[term:pad-file|Padding-Datei]]. Das [[topic:tool-uefi|UEFI-Werkzeug]] zeigt solche Strukturen als Zeilen innerhalb des Paddings, das sie enthält: FIT, Startup ACM, Boot Guard Key Manifest und Boot Guard Boot Policy. Das Padding behält im Baum seinen Platz und seine Grenzen, und die Bytes zwischen den Strukturen stehen daneben als Padding-Zeilen. Eine Zeile beginnt an der Adresse, die die FIT angibt, und ihre Länge entnimmt das Werkzeug dem Kopf der Struktur selbst. Die Details nennen Version und SVN aus dem Kopf, beim ACM zusätzlich dessen Datum. Für UEFITool bleibt eine solche Zeile Padding, und die Spalte „Typ“ weist sie auch so aus. In einer [[term:top-swap|Top-Swap]]-Kopie finden sich dieselben Strukturen an denselben Stellen.

Voraussetzung ist, dass das Abbild mit seinem Volume Top File endet. Ein Dump, an den hinter dem Ende des Abbilds Bytes angehängt sind, behält das Padding unverändert.

@see topic:tool-fit
@see topic:recipe-microcode

@term reset-vector
@name Reset-Vektor
@short Die Adresse, an der ein x86-Prozessor zu arbeiten beginnt: ganz oben im Adressraum, bei `0xFFFFFFF0`.

Das obere Ende der Adresskarte liegt am Firmware-Chip, also kommt der allererste Befehl, den die CPU je ausführt, aus dem Flash — sechzehn Bytes vor dem Ende des Abbilds, und darin ein Sprung in die [[term:sec-phase|Security-Phase]]. Der Zeiger auf die [[term:fit|FIT]] liegt knapp darunter, bei `0xFFFFFFC0`.

Auf einem heutigen Board beginnt der Start früher. Die [[term:me|Management Engine]] läuft zuerst an und nimmt die CPU erst danach aus dem Reset; der [[term:microcode|Mikrocode]], den die FIT nennt, wird vor dem Reset-Vektor angewendet; und auf einer [[term:boot-guard|Boot-Guard]]-Plattform hat längst ein [[term:acm|ACM]] den Code geprüft, zu dem der Reset-Vektor gehört. Der Reset-Vektor ist früh, aber nicht der Erste.

@see term:fit
@see term:sec-phase

@term sec-phase
@name SEC (Security-Phase)
@short Die erste UEFI-Phase: eine Maschine, in der noch kein Speicher arbeitet.

In SEC ist das System vollständig unkonfiguriert — die CPU ist noch im 16-Bit-Modus, DRAM läuft nicht. Die einzige Aufgabe der Phase ist, die nächste vorzubereiten: in den 32-Bit-Modus wechseln, einen vorläufigen Speicher einrichten (meist den CPU-Cache als RAM), den Flash in den Adressraum einblenden, [[term:pei-phase|PEI]] prüfen und übergeben.

@see term:reset-vector
@see term:ibb

@term pei-phase
@name PEI (Pre-EFI Initialization)
@short Die Phase, die den Speicher initialisiert, Modul für Modul.

Die PEI-Module — PEIMs — laufen in der Reihenfolge ihrer Abhängigkeiten: Cache und Takt der CPU, der Speichercontroller, der I/O-Hub und schließlich das DRAM selbst. PEI endet mit der Prüfung des Bootmodus: Eine Rückkehr aus S3 geht ins Boot-Script, alles andere übergibt an [[term:dxe-phase|DXE]].

Jedes PEIM liegt als eigene [[term:ffs-file|FFS-Datei]] eines eigenen Typs im Abbild — deshalb lohnt sich die Spalte „Typ“ in der Panel-Ansicht, wenn man frühen von spätem Code unterscheiden will.

@see term:sec-phase
@see term:ibb

@term dxe-phase
@name DXE / BDS
@short Die Phase, in der die eigentlichen Treiber laufen, und die, die auswählt, wovon gebootet wird.

Der größte Teil eines Firmware-Abbilds sind DXE-Treiber: Laufwerke, Netzwerk, Grafik, die Setup-Bildschirme, die Ergänzungen des Herstellers. Sie werden in den [[term:volume|Volumes]] gefunden, auf ihre Bedingungen geprüft und ausgeführt, bis keiner mehr übrig ist. Danach entscheidet der Treiber Boot Device Select (BDS), wovon gebootet wird, und tut es.

DXE ist der Teil, den [[term:boot-guard|Boot Guard]] nicht selbst prüft — siehe [[term:ibb|IBB / OBB]]. Deshalb kann eine Änderung hier auf einem Board durchgehen, auf dem eine Änderung am Bootblock nie durchginge.

@see term:volume
@see term:ibb

@term boot-guard
@name Boot Guard
@short Eine im Silizium verankerte Prüfung, dass die frühe Firmware die ist, die der Boardhersteller signiert hat.

Boot Guard macht das Silizium und nicht die Firmware zu dem, was entscheidet, ob die Firmware laufen darf. Was bei einer fehlgeschlagenen Prüfung geschieht, steht am Ende der Fertigung in den [[term:otp|Fuses]] des Chipsatzes fest, und nichts, was in den Flash geschrieben wird, ändert daran etwas.

Wie ein Board mit Boot Guard startet:

1. Die [[term:me|Management Engine]] startet aus ihrem eigenen ROM auf dem Die, prüft ihre eigene Firmware und nimmt erst danach die Haupt-CPU aus dem Reset.
2. Die CPU findet die [[term:fit|FIT]] und wendet den [[term:microcode|Mikrocode]] an, den die Tabelle nennt.
3. Die CPU lädt das Startup-[[term:acm|ACM]], das die FIT nennt, und führt es aus dem Cache aus. Der Mikrocode prüft das ACM gegen einen Schlüssel, den Intel in den Prozessor gebrannt hat — die Kette beginnt also bei etwas, dem das Silizium ohnehin vertraut.
4. Das ACM liest den Schlüssel-Hash des Herstellers und das [[term:boot-guard-profile|Profil]] aus den Fuses des Chipsatzes.
5. Das ACM prüft das [[term:key-manifest|Key Manifest]] im Abbild gegen diesen gebrannten Hash. Das ist das Glied, das *diesen* Flash an *diesen* Chipsatz bindet.
6. Das Key Manifest beglaubigt den Schlüssel, der die [[term:boot-policy|Boot Policy]] signiert; die Boot Policy nennt die Bereiche des [[term:ibb|IBB]] und ihre Hashes; das ACM prüft sie.
7. Erst dann läuft der [[term:reset-vector|Reset-Vektor]] — innerhalb von Code, der bereits geprüft ist.

Welche Bereiche abgedeckt sind, erklärt das Abbild selbst. Das [[topic:tool-uefi|UEFI-Werkzeug]] zählt diese **geschützten Bereiche** in seiner Zusammenfassungszeile.

! Bytes innerhalb eines geschützten Bereichs lassen sich nicht ändern. Die Signatur passt dann nicht mehr, und ohne den privaten Schlüssel des Herstellers ist sie nicht neu zu berechnen. Kein Werkzeug repariert das; genau darin besteht der Sinn des Mechanismus.

@see term:boot-guard-profile
@see topic:bench-safety

@term acm
@name ACM (Authenticated Code Module)
@short Ein kleines signiertes Modul, das die CPU aus ihrem eigenen Cache ausführt, bevor es brauchbaren Speicher gibt.

Ein ACM ist von Intel signiert und wird vom Mikrocode der CPU gegen einen im Die gebrannten Schlüssel geprüft. Nur das macht es zum ersten Glied einer Vertrauenskette: Im Flash gibt es nichts, was es prüft.

Das **Startup-ACM** ist dasjenige, das [[term:boot-guard|Boot Guard]] benutzt. Ein Eintrag in der [[term:fit|FIT]] benennt es, und es hat die strengste Platzierungsregel der ganzen Tabelle: In dem Bereich, aus dem es läuft, darf nichts außer ihm selbst stehen.

@see term:fit
@see term:boot-guard

@term key-manifest
@name Boot Guard Key Manifest (KM)
@short Die Hälfte der Bindung „dieser Flash — dieser Chipsatz“, die im Abbild liegt.

Das Key Manifest enthält den öffentlichen Schlüssel des Boardherstellers und den Hash des Schlüssels, der die [[term:boot-policy|Boot Policy]] signiert. Das Startup-[[term:acm|ACM]] hasht den Herstellerschlüssel darin und vergleicht das Ergebnis mit dem Wert, der in die [[term:otp|Fuses]] des Chipsatzes gebrannt ist.

Dieser gebrannte Hash ist alles, was im Silizium über den Hersteller gespeichert ist: ein Wert, einmal gesetzt, nie neu geschrieben. Er ist es, der ein signiertes Abbild zu einer Boardfamilie gehören lässt statt zu Firmware im Allgemeinen.

! Das Key Manifest durch ein selbst signiertes zu ersetzen funktioniert nicht: Ihr Schlüssel hasht zu etwas anderem, und der gebrannte Wert lässt sich nicht daran anpassen. Nur die zurückgeschriebenen Originalbytes des Herstellers stellen diesen Zustand wieder her.

@see term:boot-policy
@see term:boot-guard

@term boot-policy
@name Boot Policy Manifest (BPM)
@short Was genau geschützt ist: die Bereiche des Bootblocks und ihre Hashes.

Die Boot Policy nennt die Bereiche, aus denen der [[term:ibb|Initial Boot Block]] besteht, und hält für jeden einen Hash fest, damit das [[term:acm|ACM]] genau diese Bytes prüfen kann. Signiert ist sie mit einem Schlüssel, den das [[term:key-manifest|Key Manifest]] beglaubigt — so erstreckt sich die Vertrauenskette, die in den Fuses beginnt, auch auf sie.

Die geschützten Bereiche, die das [[topic:tool-uefi|UEFI-Werkzeug]] zählt, sind die, die hier deklariert werden.

@see term:key-manifest
@see term:ibb

@term ibb
@name IBB / OBB
@short „Initial Boot Block“ — der Teil der Firmware, den Boot Guard selbst prüft; der Rest ist Sache des Herstellers.

Der IBB ist ungefähr der Code von [[term:sec-phase|SEC]] und [[term:pei-phase|PEI]]: die frühe Firmware bis zu dem Punkt, an dem der Speicher arbeitet. Genau den hasht das [[term:acm|ACM]] und vergleicht ihn mit der [[term:boot-policy|Boot Policy]].

Alles danach ist der **OBB**, der „OEM Boot Block“, praktisch die [[term:dxe-phase|DXE]]-Hälfte. Vom IBB wird erwartet, dass er den OBB prüft, bevor er ihn ausführt — mit Code, den der Boardhersteller schreibt. Ob ein bestimmter Hersteller das tut, bleibt ihm überlassen.

Daher kommt es, dass ein Werkzeug manche Bereiche als geschützt kennzeichnet und andere nicht, und dass dieselbe Art von Änderung im einen Teil eines Abbilds unmöglich und im anderen Alltag ist.

@see term:boot-guard
@see term:boot-policy

@term boot-guard-profile
@name Boot-Guard-Profil
@short Was das Board tut, wenn die Prüfung fehlschlägt — in den Chipsatz gebrannt, nicht im Abbild gespeichert.

Drei voneinander unabhängige Dinge, und die Namen setzen sich daraus zusammen:

- **Verified Boot (V)** — die Firmware wird gegen die Signatur geprüft und bei Abweichung abgelehnt.
- **Measured Boot (M)** — die Firmware wird in das TPM gehasht, damit später etwas bemerken kann, dass sie sich geändert hat. Für sich genommen hält es nichts auf.
- **Durchsetzung** — sofortiges Abschalten, Abschalten nach einem Timeout oder gar nichts.

Die Profile in ihrer üblichen Schreibweise:

- `No_FVME` — Boot Guard abgeschaltet.
- `VE` — Verified Boot, Abschalten nach Timeout.
- `VME` — Verified und Measured, Abschalten nach Timeout.
- `VM` — Verified und Measured, aber **ohne Durchsetzung**: Das Board bootet trotzdem.
- `FVE` — Verified Boot, sofortiges Abschalten.
- `FVME` — Verified und Measured, sofortiges Abschalten.

Den *gebrannten* Wert kann kein Werkzeug aus dem Die eines [[term:pch|Chipsatzes]] auslesen, der bereits auf einem Board verbaut ist, ByteRipper eingeschlossen: Er liegt in den [[term:otp|Fuses]], und nichts im Abbild gibt an, womit ein bestimmtes Exemplar gebrannt wurde.

Wohl aber kann ein Abbild zeigen, womit es einen neuen [[term:pch|Chipsatz]] brennen wird, der noch nie auf einem Board verbaut war. Genau das ist der Fall nach einem Tausch des [[term:pch|Hubs]]: Das Profil und der Schlüssel-Hash des Herstellers liegen als Konfiguration in der [[term:me-region|ME-Region]], von Intels Image-Werkzeug dort hineingeschrieben, und daneben steht die Einstellung, ob sie beim ersten Einschalten des Boards übernommen werden. Beide Felder — das Profil und der Schlüssel-Hash — liest ByteRipper aus dem Abbild, im ME Analyzer, neben den [[term:boot-policy|geschützten Bereichen]], die das Abbild deklariert.

! Ein Board mit dem Profil `VM` bootet auch mit verändertem Bootblock. Genau deshalb kann eine Änderung, die auf einer Maschine funktioniert hat, dazu führen, dass die nächste nicht mehr startet: Das Profil ist eine Eigenschaft des Boards, nicht des Abbilds.

@see term:boot-guard
@see term:otp

@term secure-boot
@name Secure Boot
@short Etwas anderes als Boot Guard: Hier prüft die Firmware den Bootloader des Betriebssystems.

Secure Boot gehört zur UEFI-Spezifikation und liegt im [[term:nvram|NVRAM]] als ein Satz von Datenbanken:

- **db** — die Datenbank erlaubter Abbilder: Schlüssel und Hashes von Bootloadern, die laufen dürfen.
- **dbx** — die Datenbank verbotener Abbilder, die Widerrufsliste.
- **dbt** und **dbr** — die Datenbanken für Zeitstempel und Wiederherstellung.

Darüber stehen die Key Exchange Keys (**KEK**), die diese Datenbanken aktualisieren dürfen, und der Platform Key (**PK**), dem die KEKs gehören und der den Eigentümer des Boards vertritt.

! Nicht mit [[term:boot-guard|Boot Guard]] verwechseln. Secure Boot prüft, was die Firmware als Nächstes startet, und lässt sich im Setup abschalten. Boot Guard prüft die Firmware selbst und lässt sich gar nicht abschalten. Wer NVRAM von einem Spender übernimmt, ersetzt damit die Secure-Boot-Schlüssel dieser Maschine durch die des Spenders — ein häufiger Grund dafür, dass eine reparierte Maschine ein Betriebssystem nicht mehr bootet, mit dem vorher alles in Ordnung war.

@see term:nvram
@see term:boot-guard

@term top-swap
@name Top Swap
@short Eine Chipsatz-Funktion, die eine zweite Kopie des Boot-Blocks einblendet, wenn die erste versagt.

Die Platine enthält zwei Boot-Blöcke, und ein Chipsatz-Bit entscheidet, welchen der Prozessor sieht. Das ist ein Wiederherstellungsmechanismus: Schlägt das Beschreiben der einen Kopie fehl, kann die Platine unter Umständen mit der anderen starten.

Daraus folgt, dass ein Image berechtigterweise zwei fast gleiche Boot-Blöcke enthalten kann, und ein Vergleich zeigt beide.

ByteRipper erkennt die Kopie an ihrer FIT: Als Kopie gilt der Block unmittelbar unter dem obersten Block der BIOS-Region, wenn er einen FIT-Zeiger mit demselben Wert und eine FIT-Tabelle an derselben Stelle enthält. Die äußeren Zeilen der Kopie tragen den Zusatz **(Top-Swap-Kopie)**, und die Detailliste der äußeren Zeilen beider Blöcke gibt an, wo die jeweils andere Kopie liegt und ob die beiden Kopien übereinstimmen. Das Kontextmenü jeder Zeile beider Blöcke bietet **Zur Top-Swap-Kopie** oder **Zum Original** an; der Befehl wählt dieselbe Zeile im anderen Block aus.

Die Boot-Guard-Bereiche beziehen sich auf den obersten Block. Bei gesetztem Top Swap blendet der Chipsatz die Kopie unter denselben Adressen ein, und geprüft wird dann sie. Eine Änderung am Boot-Block ist deshalb in beiden Kopien vorzunehmen; das FIT-Panel tut dies für die Tabelle, die es bearbeitet.

@see topic:tool-fit

@term vscc
@name VSCC-Tabelle
@short Die Liste der Flash-Chips, die der Descriptor ansteuern kann.

„Vendor Specific Component Capabilities“: je unterstütztem Chip die Befehle und Zeiten, die der Chipsatz mit ihm verwenden soll. Wurde eine Platine mit einem Flash-Chip repariert, dessen ID nicht in dieser Tabelle steht, funktioniert das Beschreiben „von innen“ womöglich nicht — ein externer Programmer schon.

@see term:flash-descriptor

@term non-uefi-data
@name Nicht-UEFI-Daten
@short Bytes im Image, die der Parser als keine bekannte Struktur erkennt.

Kein Fehler. Hersteller legen ständig Eigenes in Firmware-Images, und ein EC-Image oder ein Option-ROM innerhalb einer BIOS-Region ist ein Format für sich.

Eine Region, die aus Volumes bestehen sollte und sich als Nicht-UEFI-Daten liest, ist dagegen eine beschädigte Region.

Denselben Namen trägt der Rest des Datenteils einer Datei, sobald er sich nicht mehr als [[term:section|Sections]] liest — eine Section-Größe von null oder eine größere als der Rest —, und der Rest eines Volumes, sobald ein Datei-Header mehr angibt, als das Volume noch enthält. UEFITool liest beides ebenso. Eine [[term:sound|Audiodatei]], die dort liegt, wo die Sections einer Datei stünden, erscheint als Zeile innerhalb solcher Daten.

@term pei
@name PEI
@short Pre-EFI Initialization: die Firmware-Phase nach SEC, in der der Speicher eingerichtet wird und PEIMs laufen.

PEI ist eine kleine Umgebung: Dauerhafter Speicher ist zu Beginn noch nicht vorhanden. Der PEI Core veröffentlicht die Dienste, die ein [[term:peim|PEIM]] nutzt, führt die PEIMs jedes Firmware-Volumes aus und installiert einige PPIs selbst. [[topic:pei-dxe]] erklärt die Phasen und die Ausführung.

@see term:peim
@see term:ppi
@see topic:pei-dxe

@term peim
@name PEIM
@short PEI Module: ein FFS-File vom Typ PEIM (0x06), das in der PEI-Phase läuft.

Ein PEIM ist eine Datei in einem Firmware-Volume; ihr Rumpf besteht aus [[term:section|Sections]]: ein Abhängigkeitsausdruck (`0x1B`), ein TE- oder PE32-Image, eine Name-Section und oft eine Version-Section. Der Einstiegspunkt erhält das Datei-Handle und die PEI-Services-Tabelle. Der PEIM kann PPIs installieren und HOBs anlegen; der PEI Core ruft ihn auf, wenn sein Abhängigkeitsausdruck für die bisher installierten PPIs wahr ist. Ein kombinierter PEIM und DXE-Treiber (Typ `0x08`) enthält Bilder beider Arten.

@see term:pei
@see term:ppi
@see term:depex
@see topic:pei-dxe

@term ppi
@name PPI
@short PEIM-to-PEIM Interface: eine GUID und eine Tabelle von Funktionen oder ein Datenstück, das ein PEIM für die anderen veröffentlicht.

Ein PPI wird mit `InstallPpi` installiert und mit `LocatePpi` gefunden; ein PEIM kann sein Erscheinen mit `NotifyPpi` abonnieren. Mehrere Module können dieselbe GUID installieren, und dem Dispatcher genügt eine beliebige Instanz. Ein Abhängigkeitsausdruck nennt daher die Schnittstelle, nicht ein Modul. In DXE heißt dieselbe Idee [[term:protocol|Protokoll]].

@see term:peim
@see term:protocol
@see term:depex

@term depex
@name DEPEX
@short Abhängigkeitsausdruck: der Bytecode, der die PPIs oder Protokolle nennt, die ein Modul zum Ausführen braucht.

Der Rumpf ist ein Postfix-Ausdruck: `PUSH` einer GUID, dann verbinden `AND`, `OR` und `NOT` die Werte, `END` schließt ab; `TRUE` und `FALSE` sind Literale. Ein DXE-Ausdruck darf mit `BEFORE`, `AFTER` oder `SOR` beginnen; sie legen fest, wann der Treiber ausgeführt wird. Der Section-Typ ist `0x1B` für PEI, `0x13` für DXE und `0x1C` für MM.[[edition:|| Der Tab „Interfaces“ des [[topic:code-panel|Code-Bereichs]] zeigt ihn unter **Abhängigkeitsausdruck**.]] Der Ausdruck nennt eine Schnittstelle: Das Modul, das die GUID installiert, steht nicht im Image, und es können mehrere sein. [[topic:pei-dxe]] erklärt, wie man einen Installierer sucht.

@see term:pei
@see term:dxe
@see term:ppi
@see topic:pei-dxe

@term module-installs
@name Installiert
@short Die PPIs oder Protokolle, die ein Modul installiert, wie die Analyse sie aus dem Code gelesen hat.

Ein Modul installiert ein [[term:ppi|PPI]] mit `InstallPpi` und ersetzt ein früher installiertes mit `ReInstallPpi`; in DXE installiert es ein [[term:protocol|Protokoll]] mit `InstallProtocolInterface` oder `InstallMultipleProtocolInterfaces`. Ein installiertes Interface kann den [[term:depex|Abhängigkeitsausdruck]] der Module erfüllen, die darauf warten. Diese Liste zeigt daher, welchen Modulen dieses Modul den Start ermöglicht.

Die Analyse erfasst zu jedem Interface die Bedingung, unter der es installiert wird: **immer** oder ein besonderer Fall wie die Rückkehr aus S3 oder die Wiederherstellung. **installiert neu** kennzeichnet den Ersatz eines früher installierten Interfaces, **an den Kern übergeben** eine Liste, die dem Kern beim Start übergeben und nicht per Aufruf installiert wird. Startet ein Modul nicht, das starten sollte, ist zu prüfen, ob das Modul gelaufen ist, das das erwartete Interface installiert, und ob dessen Bedingung erfüllt war.

@see term:module-locates
@see term:module-notified-of
@see term:depex

@term module-locates
@name Sucht
@short Die PPIs oder Protokolle, die ein Modul zur Laufzeit über seinen Abhängigkeitsausdruck hinaus sucht.

Ein Modul fordert ein Interface mit `LocatePpi` an, in DXE mit `LocateProtocol` oder `HandleProtocol`. Ein Interface, das der [[term:depex|Abhängigkeitsausdruck]] verlangt, ist vor dem Start des Moduls installiert; ein Interface, das das Modul nur sucht, kann fehlen, und das Modul entscheidet dann selbst, wie es weitergeht.

Die Analyse kennzeichnet eine Suche als **erforderlich**, wenn das Modul ohne das Interface anhält oder mit einem Fehler endet, und als **optional**, wenn es ohne das Interface weiterarbeitet. Eine fehlgeschlagene erforderliche Suche ist ein häufiger Grund dafür, dass ein Modul startet, aber kein sichtbares Ergebnis liefert.

@see term:module-installs
@see term:module-notified-of
@see term:depex

@term module-notified-of
@name Benachrichtigt über
@short Die PPIs oder Protokolle, über deren Erscheinen ein Modul benachrichtigt werden will.

Ein Modul registriert eine Rückruffunktion mit `NotifyPpi`, in DXE mit `RegisterProtocolNotify` oder einem Benachrichtigungsereignis, und der Kern ruft sie auf, sobald ein anderes Modul dieses Interface installiert. Ein Teil der Arbeit des Moduls geschieht daher nicht beim Start, sondern in dem Augenblick, in dem das Interface erscheint: nach dem Erkennen des Speichers, am Ende von PEI, wenn die Konsole bereit ist.

Die Analyse erfasst zu jedem Interface die Bedingung, unter der sich das Modul dafür registriert. Wird das Interface nie installiert, unterbleibt dieser Teil der Arbeit des Moduls.

@see term:module-installs
@see term:module-locates
@see term:ppi

@term dxe
@name DXE
@short Driver Execution Environment: die Phase nach PEI, in der DXE-Treiber Protokolle installieren und die Boot-Services entstehen.

Der DXE Core ist selbst ein Treiber. Der Dispatcher geht das DXE-Firmware-Volume durch, wertet den Abhängigkeitsausdruck jedes Treibers gegen die bisher installierten Protokolle aus und ruft den Treiber auf, wenn er wahr ist. Was ein Treiber veröffentlicht, ist ein Protokoll: eine GUID und eine Tabelle von Funktionen, das DXE-Gegenstück zu einem PPI. [[topic:pei-dxe]] beschreibt die ganze Kette.

@see term:dxe-driver
@see term:protocol
@see topic:pei-dxe

@term dxe-driver
@name DXE-Treiber
@short Ein Firmware-Volume-File vom Typ DRIVER (0x07), das in der DXE-Phase läuft.

Ein DXE-Treiber ist ein PE32- oder TE-Image. Sein Abhängigkeitsausdruck (Section `0x13`) nennt Protokolle; der DXE Core ruft seinen Einstiegspunkt auf, der das Image-Handle und die Systemtabelle erhält, und der Treiber installiert seine Protokolle. Eine UEFI-Anwendung (Typ `0x09`) ist kein Treiber: Sie wird auf Anfrage gestartet und beendet sich. Ein PEIM läuft früher, in PEI.

@see term:dxe
@see term:protocol
@see term:depex
@see topic:pei-dxe

@term protocol
@name Protokoll
@short Die Schnittstelle von DXE: eine GUID und eine Tabelle von Funktionen, das DXE-Gegenstück zu einem PPI.

Ein Treiber installiert ein Protokoll, ein anderer Treiber findet es über die Boot-Services. Mehrere Treiber können dieselbe GUID installieren; dem Dispatcher genügt ein beliebiger. Ein Abhängigkeitsausdruck nennt das Protokoll, nicht den Treiber, der es installiert. Das Gegenstück in PEI ist ein [[term:ppi|PPI]].

@see term:dxe
@see term:ppi
@see topic:pei-dxe
