# Vibe Ride

Indoor cycling in the browser. Vibe Ride connects to a smart trainer over Bluetooth and runs structured workouts or real climbs on it.

- **Workouts** are plain text, such as `5x (3m 110%, 2m 55%)`. You can also import `.zwo` files.
- **Training plan:** about eight weeks to raise your FTP, with workouts and routes. It starts and ends with a ramp test and can be arranged around a cycling trip.
- **Routes** come from `.gpx` files or a list of places. The trainer follows the slope, with virtual gears, and a zoomable OpenStreetMap shows where you are. Thirty are included, from flat lake loops to Alpe d'Huez, the Stelvio and five ways up the Teide.
- **Devices:** a smart trainer, a power sensor such as power pedals, a heart rate sensor, and one or both controllers of a Zwift Click for shifting.
- **History** is saved on your computer. Export rides as `.fit` or `.tcx`, or upload them to [Intervals.icu](https://intervals.icu). If they also get there through Garmin Connect, turn off automatic uploads in the Intervals.icu dialog to avoid duplicates.

## Getting started

You need:

- [Node.js](https://nodejs.org) 22.18 or newer
- Chrome or Edge on a computer with Bluetooth ([Brave](#brave) needs an extra setting). Firefox and Safari don't support Web Bluetooth, so they can't connect to your devices.
- a smart trainer, or none at all if you only want to try the app

**1. Start the app**

```bash
npm install
npm run dev
```

Open <http://127.0.0.1:5180>, and always use this address. The browser treats `localhost` as a different site, with its own workouts and devices.

**2. Connect your devices**

Wake up the trainer and close other apps that may be connected to it. Then click **Connect trainer** and choose it from the list. Do the same for a power sensor, Zwift Click and heart rate sensor if you have them. The two controllers of a Zwift Click v2 have a button each, and an original Click goes under **right Click**.

A separate power sensor is optional. Without one, the app uses the trainer's built-in power meter.

On a Mac, Chrome also needs permission to use Bluetooth. If no devices show up, allow it in **System Settings → Privacy & Security → Bluetooth** and restart Chrome.

Without a trainer, click **Simulate** instead.

**3. Ride**

Set your FTP at the top right, choose a workout or a route, and click **Start ride**. The dial shows your current power and which of the seven training zones it is in, from recovery to neuromuscular. The zones follow from your FTP.

### Raise your FTP

Open **Plan**, click **New plan** and choose when you start and how often you ride. Each week has two hard rides, and the others are easy. They are on Tuesday, Wednesday, Friday and Sunday, and a fifth one is on Thursday. If you enter a trip and the days you ride there, the plan lets you arrive rested, alternates long climbs with easier days, and goes on afterwards.

You can have several plans. The tree on the left holds their weeks and rides, and a click on a plan shows its calendar.

- Start rides from the **Plan** tab, and they are ticked off by themselves. Tick rides outdoors by hand.
- On routes, the dial marks the power to hold. You can choose another route of the same kind.
- If you miss a ride, leave it out instead of catching up.
- In the **ramp test**, each minute gets harder. When you can't go on, press → to cool down. The app then suggests 75% of your best minute as your new FTP. This fits most riders within a few percent. If threshold workouts feel far too hard or too easy, change it by hand.

### Zwift Click

| Controller | Shift up | Shift down |
| --- | --- | --- |
| Right (+ and letters) | + | B |
| Left (− and arrows) | ↑ | − or ↓ |

Connect one of them or both. When you press a button, the controller's name lights up at the top, so you can see which one it is.

**The left one is locked.** Zwift only lets it work for about a day at a time: it connects, but its buttons do nothing. There are two ways to unlock it, and neither needs a subscription:

- Click **Log in to Zwift** and use your Zwift account. The app then unlocks it each time it connects. This needs internet and isn't an official interface, so Zwift may object to its use or change it.
- Connect it in the Zwift app for about 30 seconds, quit Zwift and connect it here again.

The right one is never locked. Firmware updates from Zwift may change all this.

### Connect automatically

The app can reconnect your devices each time you open it. Chrome needs a flag for this:

1. Open `chrome://flags/#enable-web-bluetooth-new-permissions-backend`. Chrome doesn't open such links with a click, so paste it into the address bar.
2. Choose **Enabled** and restart Chrome.
3. Open Vibe Ride and connect each device once more by hand.

From then on, they connect by themselves whenever they are awake. After 5 minutes without riding, the app lets go of them to save their batteries. Click one of them to reconnect them all.

This is an experimental setting, so its name may change. Everything else works without it.

### Brave

Brave turns Web Bluetooth off by default. Enable `brave://flags/#brave-web-bluetooth-api` and restart Brave. To connect automatically, also enable `brave://flags/#enable-web-bluetooth-new-permissions-backend`.

### Development

`npm run check` checks the types and `npm test` runs the tests.

## Your data

Rides are saved in the `rides` folder, training plans in the `plans` folder, and your Intervals.icu key and Zwift login in `~/.config/vibe-ride`. Your Zwift password is sent to Zwift but not saved. Git ignores the first two, and the third is outside the project.

When you plan a route, the places you enter are sent to [Photon](https://photon.komoot.io) and to [BRouter](https://brouter.de) or [Valhalla](https://valhalla.github.io/valhalla/). If you import a track without elevation, its coordinates are sent to [Open-Meteo](https://open-meteo.com).

The map of a route is loaded from [OpenStreetMap](https://www.openstreetmap.org) when you open the route or ride it, so its servers see which area you look at. Without internet, you still see the shape of the route.

## Licence

The code is available under the [MIT licence](LICENSE).

The exception is the included routes in [`public/routes`](public/routes). Their roads are map data [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) and routed with [BRouter](https://brouter.de). Their heights were read from these open terrain models at points along the road and rounded. The Italian ones and those added in 2027 were also smoothed, and tunnels and bridges bridged:

| Routes | Heights | Licence |
| --- | --- | --- |
| Alpe d'Huez, Mont Ventoux, Tourmalet, Galibier, Izoard, Lake Annecy, Nice to Menton | [RGE ALTI](https://www.data.gouv.fr/datasets/rge-alti-r), IGN France, read on 28 December 2026 and 1 January 2027 | [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/) |
| Stelvio, Mortirolo, Monte Zoncolan, Sella Ronda | [TINITALY 1.1](https://doi.org/10.13127/tinitaly/1.1), Tarquini et al., INGV | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Angliru and all routes on Mallorca and Tenerife | MDT05, [CC BY 4.0 scne.es](https://www.scne.es) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Gotthard Pass, Furka Pass, Lake Zurich | © [swisstopo](https://www.swisstopo.admin.ch) | [Free use with credit](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) |
| Amsterdam, Wachau | [Copernicus DEM GLO-30](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM) © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved | Free use with credit |

Vibe Ride is an independent project, not affiliated with Zwift, Intervals.icu or any other company named here.
