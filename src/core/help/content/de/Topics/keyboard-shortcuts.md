@source-sha 7856a6022a94307daf1535743aa3a0a069d5a611899932ba180487c467d84615
# Kurzbefehle

> **Ablage ▸ Einstellungen…**, Bereich **Kurzbefehle** — auf welche Tasten die Menübefehle reagieren: ein mitgeliefertes Profil oder ein eigener Satz.

## Profile

Ein Profil ist ein vollständiger Satz von Kurzbefehlen: Für jeden Menübefehl legt es fest, mit welcher Tastenkombination er ausgeführt wird oder dass er keine hat. Die Menüs reagieren auf genau ein Profil, das im Menü **Profil** gewählte; die Wahl gilt sofort und in allen [[edition:Tabs der Seite||Fenstern]]. Diese Hilfe nennt die Tasten des gewählten Profils.

Das Programm bringt fertige Profile mit: **Standard** mit den eigenen Kurzbefehlen des Programms und **HxD** mit denen von HxD für Windows, für alle, die an dieses Programm gewöhnt sind. Der Strg-Taste eines Windows-Programms entspricht auf einer Mac-Tastatur ⌘, auf jeder anderen Strg selbst. Die mitgelieferten Profile lassen sich nicht ändern.

**Benutzerdefiniert** ist ein eigenes Profil. Seine Grundlage ist stets eines der mitgelieferten Profile — das zuvor gewählte —, und es enthält nur die von Ihnen geänderten Kurzbefehle; alle übrigen Befehle haben die Kurzbefehle der Grundlage. Wird **Benutzerdefiniert** gewählt oder ein Kurzbefehl geändert, während ein mitgeliefertes Profil gewählt ist, wird dieses Profil zur Grundlage, und die geänderten Kurzbefehle bleiben erhalten. **Benutzerdefiniert neu anlegen aus**, nur bei gewähltem benutzerdefiniertem Profil sichtbar, verwirft alle Änderungen und macht das benutzerdefinierte Profil zu einer reinen Kopie eines mitgelieferten; das Programm fragt vorher nach.

In jedem Profil fragt eine Änderung, die die Länge der Datei ändert, zuvor nach, sofern das unter **Allgemein** nicht ausgeschaltet ist ([[topic:editing|Bytes bearbeiten]]). Auf einer PC-Tastatur löscht die Rücktaste im Dump das Byte vor dem Cursor, solange Entf allein Bytes löscht, wie im Profil HxD.

Einige Tasten gelten in jedem Profil: F1 öffnet diese Hilfe, auf einer PC-Tastatur führt auch Strg+Y „Wiederholen“ aus[[edition:||, und auch Strg+F4 schließt die vorne liegende Datei]] — jeweils nur, solange das Profil diese Kombination keinem anderen Befehl gibt.

[[edition:## Tasten, die der Browser behält

Einige Kombinationen behält der Browser für sich — ein neuer Tab oder ein neues Fenster, das Schließen des Tabs, der Wechsel zu einem Tab über seine Nummer, der Seitenzoom, die Entwicklerwerkzeuge und auf dem Mac außerdem Beenden, Ausblenden und seine eigenen Einstellungen — und gibt sie nie an eine Seite weiter. Hat ein Befehl eine dieser Kombinationen als Kurzbefehl, zeigt das Menü bei ihm keinen Kurzbefehl, und in der Liste ist er durchgestrichen; das Eingabefeld für einen neuen Kurzbefehl nimmt solche Kombinationen nicht an.

||]]## Die Befehlsliste

Die Liste zeigt alle Menübefehle, nach Menüs gruppiert, mit ihrem Kurzbefehl im gewählten Profil. Im benutzerdefinierten Profil erscheinen von Ihnen geänderte Kurzbefehle fett. Das Feld über der Liste zeigt nur die Befehle, deren Name den eingegebenen Text enthält.

So erhält ein Befehl einen neuen Kurzbefehl:

1. Auf seinen Kurzbefehl doppelklicken oder den Befehl auswählen und Return drücken. An der Stelle des Kurzbefehls erscheint ein Eingabefeld.
2. Die neue Tastenkombination drücken. **⌫** lässt den Befehl ohne Kurzbefehl, **Esc** bricht die Eingabe ab.

Ein Rechtsklick auf einen Befehl öffnet ein Menü mit **Kurzbefehl festlegen…** und **Kurzbefehl entfernen**. **⌫** auf einem ausgewählten Befehl entfernt dessen Kurzbefehl, ohne das Eingabefeld zu öffnen. Die Schaltflächen unter der Liste wirken auf den ausgewählten Befehl: **Kurzbefehl entfernen** lässt ihn ohne Kurzbefehl, **Wiederherstellen** gibt ihm den Kurzbefehl der Grundlage zurück.

Ein Buchstabe, eine Ziffer oder eine Pfeiltaste braucht auf einer Mac-Tastatur ⌘ oder ⌃, auf jeder anderen Strg: Ohne sie wird die Taste in den Dump oder in ein Textfeld eingegeben. Pfeiltasten mit dieser Taste, mit oder ohne Umschalttaste, bewegen den Cursor im Dump und lassen sich keinem Befehl zuweisen. Funktionstasten und ⌦ (Entf) sind auch ohne Sondertaste zulässig. Auf den meisten Mac-Tastaturen steuern die Funktionstasten Helligkeit und Lautstärke und sind dann zusammen mit Fn zu drücken, sofern in den Tastatureinstellungen von macOS „Die Tasten F1, F2 usw. als Standard-Funktionstasten verwenden“ nicht eingeschaltet ist.

## Konflikte

Ein Kurzbefehl kann zwei Befehlen zugewiesen sein — meist während er von einem Befehl auf einen anderen verlegt wird. Beide Befehle werden rot mit ⚠ markiert, die Zeile unter der Liste weist darauf hin, und **Nächster Konflikt** wählt sie nacheinander aus. Solange der Konflikt besteht, wirkt die Taste nur für den Befehl, der im Menü zuerst steht; beim anderen zeigt das Menü keinen Kurzbefehl.

## Textfelder und Listen

In der Suchleiste, in Formularen und in Notizen wirken die Tasten zum Ausschneiden, Kopieren, Einsetzen, Alles-Auswählen, Widerrufen und Wiederholen stets auf den Text, gleich welchem Befehl das Profil sie zuweist. ⌦ (Entf) erreicht einen Menübefehl nur aus dem Dump; in einem Textfeld löscht die Taste das nächste Zeichen, in einer Liste entfernt sie die ausgewählte Zeile. Funktionstasten erreichen das Menü von überall, auch aus der Suchleiste.
