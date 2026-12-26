# HomeKnob-Adapter – Einstellungen

English: [doc/settings.md](../settings.md)

HomeKnob ist eine runde Smart-Home-Fernbedienung mit Drehring und Touch-Display. Dieser Adapter legt fest,
welche Räume und Geräte die Knobs zeigen, und macht aus einer Drehung am Ring einen Befehl an einen
ioBroker-Datenpunkt. Beliebig viele Knobs können sich verbinden; alle zeigen dieselben Geräte und Favoriten,
den Raum wählt jeder für sich.

## Einrichtung

Die Reiter der Einstellungen folgen diesen Schritten. Nach jedem Schritt speichern.

1. **Start** – kurze Einführung und ein Link auf diese Seite.
2. **Import** (nur wenn yahka installiert ist) – übernimmt die Geräte einer yahka-Instanz: Typ, Name, Raum
   und die Datenpunkte ihrer Eigenschaften. „Alle Geräte ersetzen“ fragt vorher nach. Das Ergebnis steht
   unter dem Knopf; speichern, um die Geräte zu behalten.
3. **Räume** – die Räume auf dem Knob, in dieser Reihenfolge (auf dem Knob nach links und rechts wischen).
   ioBroker-Raum wählen (`enum.rooms`), optional einen eigenen Namen für den Knob vergeben, Symbol wählen.
   Räume, die ein Gerät nutzt, kommen beim Speichern von selbst dazu.
4. **Geräte** – links die Liste, rechts das gewählte Gerät. Ein ioBroker-Gerät, einen Kanal oder einen Datenpunkt wählen und **Gerät hinzufügen**
   drücken. Der Adapter sieht sich die Datenpunkte darunter an und schlägt Typ, Name, Raum und
   Eigenschaften vor (siehe „Wie Geräte erkannt werden“). Danach das Gerät aufklappen und prüfen. Jedes
   Gerät zeigt nur die Eigenschaften seines Typs.
   Jedes Gerät braucht einen **Raum**: Ein Gerät ohne Raum zeigen die Knobs nur, wenn es ein Favorit ist.
   Solche Geräte sind in der Liste und im Reiter Knobs markiert.
   **Nach Typ** und **A–Z** über der Liste gruppieren und sortieren sie, einzeln oder zusammen. Das ändert nur die
   Ansicht: Auf den Knobs gilt die Reihenfolge der Liste ohne beides, und nur dann ändern die Pfeile sie.
5. **Knobs** – alle Knobs mit ihrem Zustand: verbunden oder nicht, Raum auf dem Display, Akku, WLAN, Firmware. Die
   Seite aktualisiert sich selbst. Neuen Knob einschalten: Er erscheint oben und zeigt auf seinem Display einen
   sechsstelligen Code. Diesen Code eintippen und **Verbinden** drücken. Gekoppelt wird nur der Knob mit diesem
   Code; er bekommt seinen eigenen Schlüssel und zeigt deine Räume.
   Einen nicht mehr genutzten Knob löscht der Papierkorb, solange der Knob nicht verbunden ist. Verbindet er sich
   wieder, muss er neu gekoppelt werden.
6. **Netzwerk** – Adresse und Port des Servers (Standard: alle Adressen, Port 8099); normalerweise nichts zu ändern.
   Die Knobs finden den Adapter von selbst (mDNS-Dienst `_homeknob._tcp`). Dafür müssen Knobs und ioBroker im
   selben Netzwerk sein; in Docker braucht der Container den Netzwerkmodus „host“.

An deine Geräte wird erst etwas geschrieben, wenn ein gekoppelter Knob einen Befehl schickt.

## Gerätetypen

| Typ | Für | Eigenschaften |
|---|---|---|
| `light` | Lampe, dimmbar oder nicht | `on`, `brightness`, `ct` |
| `switch` | Steckdose, alles was ein- und ausgeschaltet wird | `on` |
| `blind` | Rollladen, Jalousie, Markise | `position`, `stop`, `tilt`, `moving` |
| `thermostat` | Heizung oder Kühlung | `setpoint`, `actual`, `mode`, `humidity` |
| `scene` | Szene oder Skript | `trigger` |
| `sensor` | Temperatur, Kontakte, Bewegung, Luft | `temperature`, `humidity`, `contact`, `motion`, `co2`, `voc`, `air_quality`, `battery_low` |
| `energy` | Strom: normaler Zähler, auch Solar, Netz, Speicher | `load`, `energy_total`, `pv`, `grid`, `battery_power`, `battery` |
| `gas` | Gaszähler | `gas_total` |
| `water` | Wasserzähler | `water_total` |

Ein Gerät braucht mindestens eine Eigenschaft mit Datenpunkt. Leere Eigenschaften werden nicht genutzt.

## Szenen

Ein Gerät vom Typ `scene` hat eine Eigenschaft, `trigger`: Antippen am Knob schreibt `true` in den Datenpunkt.

- **ioBroker-Adapter „scenes“:** die Szene dort anlegen, dann im Reiter Geräte ihren Datenpunkt `scene.0.<Name>`
  wählen und **Gerät hinzufügen** drücken. Eine Szene mit Werten für „aus“ (Gruppe) passt besser als Typ `switch`.
- **Skript:** einen Datenpunkt vom Typ Logikwert anlegen, als `trigger` wählen und im Skript auf `true` reagieren
  (auf jedes Schreiben, nicht nur auf Änderungen) oder ihn am Ende wieder auf `false` setzen.
- **Szenen einer anderen Smart-Home-App:** ioBroker sieht sie nicht. Kann die App Automationen durch einen Schalter
  starten, in ioBroker einen Logikwert anlegen, ihn als Schalter in die App bringen (zum Beispiel mit yahka) und dort
  mit der Automation „Schalter wird eingeschaltet“ die Szene starten und den Schalter wieder ausschalten. Dieser
  Datenpunkt ist der `trigger`.

## Eigenschaften

| Eigenschaft | Wert auf dem Knob | Knob kann stellen | Hinweise |
|---|---|---|---|
| `on` | an/aus | ja | Dimmer ohne eigenen An/aus-Datenpunkt: Helligkeit wählen und Umrechnung „An/aus aus Helligkeit“. |
| `brightness` | 0–100 % | ja | Andere Bereiche mit „Bereich skalieren“, z. B. `0..255` oder `0..1`. |
| `ct` | Kelvin | ja | Farbtemperatur. |
| `position` | 0 = zu, 100 = offen | ja | Zählt das Gerät andersherum: „Umkehren“. |
| `stop` | – | ja (Taster) | Datenpunkt, der den Rollladen anhält; es wird `true` geschrieben. |
| `tilt` | 0–100 % | ja | Lamellenwinkel. |
| `moving` | `up`, `down`, `stop` | nein | Zahlen über eine Wertetabelle, z. B. `0=stop;1=up;2=down`. |
| `setpoint` | °C | ja | Standardbereich 5–30 °C, Schritt 0,5. |
| `actual` | °C | nein | Gemessene Raumtemperatur eines Thermostats. |
| `mode` | Text | ja | Zum Beispiel `auto`, `manual`, `eco`. |
| `humidity` | % | nein | |
| `trigger` | – | ja (Taster) | Startet die Szene; es wird `true` geschrieben. |
| `temperature` | °C | nein | |
| `contact` | `true` = offen | nein | Kontakt meldet `true` = zu: „An/aus umkehren“. |
| `motion` | `true` = Bewegung | nein | |
| `co2` | ppm | nein | |
| `voc` | Zahl | nein | |
| `air_quality` | 1 (gut) – 5 (schlecht) | nein | |
| `battery_low` | `true` = wechseln | nein | |
| `pv`, `load` | W | nein | Solarleistung, Verbrauch. |
| `grid` | W | nein | + Bezug, − Einspeisung. |
| `battery_power` | W | nein | + Laden, − Entladen. |
| `battery` | % | nein | Speicherstand. |
| `energy_total` | kWh | nein | Zählerstand; Wh und MWh werden umgerechnet. |
| `gas_total` | m³ oder kWh | nein | Zählerstand in der Einheit deines Datenpunkts; m³ und kWh werden nicht ineinander umgerechnet. |
| `water_total` | l oder m³ | nein | Zählerstand, wird bei Bedarf umgerechnet. |

Messwerte rechnet der Adapter aus der Einheit des ioBroker-Objekts um (W/kW, Wh/kWh, l/m³, °C/°F). Fehlt sie
dort oder ist sie falsch, **Einheit des Datenpunkts** ändern: Das Feld zeigt die Einheit des Objekts, darunter steht,
ob dort eine gefunden wurde.

### Felder einer Eigenschaft

- **Datenpunkt** – wird gelesen und für Befehle geschrieben.
- **Datenpunkt für Befehle (optional)** – wenn Befehle an einen anderen Datenpunkt gehen, z. B.
  `SET_POINT_TEMPERATURE`, während `ACTUAL_TEMPERATURE` gelesen wird, oder Ziel- und Ist-Position.
- **Umrechnung** und **Parameter**:

  | Umrechnung | Parameter | Beispiel |
  |---|---|---|
  | Keine Umrechnung | – | |
  | Umkehren (Max − Wert) | Maximum, Standard 100 | Rollladen mit 100 = zu |
  | Bereich auf 0–100 skalieren | Bereich des Datenpunkts | `0..255`, `0..1` |
  | Wertetabelle | `Datenpunkt=Knob;…` | `0=stop;1=up;2=down` |
  | An/aus aus Helligkeit | Helligkeit beim Einschalten, wenn keine frühere bekannt ist | Dimmer mit nur einem Datenpunkt |
  | An/aus umkehren | – | Kontakt mit `true` = zu |

- Im **Expertenmodus** zusätzlich: **Nur bestätigte Werte** (nur Werte mit `ack = true` zeigen, z. B. während
  ein Rollladen fährt), **Min**, **Max**, **Schritt** und **Einheit** (statt der Vorgaben der Eigenschaft).

## Wie Geräte erkannt werden

„Gerät hinzufügen“ sieht sich die Datenpunkte unter dem gewählten Objekt an (bei einem einzelnen
Datenpunkt auch seine Nachbarn):

1. Zuerst **Rollen**: `switch.light`, `level.dimmer`, `level.blind`, `button.stop`, `level.temperature`,
   `value.temperature`, `value.humidity`, `sensor.window`, `sensor.motion`, `value.co2`, `indicator.lowbat`, …
2. Dann **bekannte Namen**: `STATE`, `LEVEL`, `STOP`, `LEVEL_2`, `SET_POINT_TEMPERATURE`,
   `ACTUAL_TEMPERATURE`, `HUMIDITY`, `MOTION`, `LOW_BAT`, …
3. Typ: Eine Position ergibt einen Rollladen, eine Solltemperatur ein Thermostat, eine Helligkeit ein Licht,
   ein schreibbares An/aus einen Schalter (ein Licht, wenn der Name es sagt), sonst einen Sensor.
4. Prozentwerte mit anderem Maximum (0–1, 0–255) bekommen „Bereich skalieren“. Ein Dimmer ohne
   An/aus-Datenpunkt bekommt „An/aus aus Helligkeit“.
5. Der Raum kommt aus dem ioBroker-Raum des Objekts oder seines ersten Datenpunkts.

Alles lässt sich danach ändern.

## Knobs und Datenpunkte

| Datenpunkt | Bedeutung |
|---|---|
| `info.connection` | der Server wartet auf Knobs (ob ein Knob verbunden ist: `knobs.<id>.online`) |
| `knobs.<id>.online` | Knob verbunden |
| `knobs.<id>.room` | gezeigter Raum; einen Raumnamen (oder seinen ioBroker-Raum) schreiben, um diesen Raum zu zeigen |
| `knobs.all.room` | Raumnamen schreiben, um ihn auf allen Knobs zu zeigen |
| `knobs.<id>.battery`, `.charging`, `.rssi`, `.firmware` | vom Knob gemeldet |
| `knobs.<id>.pairingCode`, `.approve` | Koppeln: den Code vom Knob in `.approve` schreiben (oder Reiter Knobs) |
| `knobs.<id>.events.*` | Eingaben am Knob, für Skripte |
