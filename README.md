# Vibe Ride

Indoor cycling in the browser. Vibe Ride connects to a smart trainer over Bluetooth and runs structured workouts or real climbs on it.

- **Workouts** are plain text, such as `5x (3m 110%, 2m 55%)`. You can also import `.zwo` files.
- **Routes** come from `.gpx` files or a list of places. The trainer follows the slope, with virtual gears, and a zoomable OpenStreetMap shows where you are. Eleven famous ones are included, such as Alpe d'Huez, Mont Ventoux, the Stelvio and the Sella Ronda.
- **The coach** rides ahead of you in 3D, sets the pace, points at you and shouts. He insults you when you are slow. Turn him off with **Coach** at the top.
- **Devices:** a smart trainer, a power sensor such as power pedals, a heart rate sensor, and a Zwift Click for shifting.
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

Wake up the trainer and close other apps that may be connected to it. Then click **Connect trainer** and choose it from the list. Do the same for a power sensor, Zwift Click and heart rate sensor if you have them.

A separate power sensor is optional. Without one, the app uses the trainer's built-in power meter.

On a Mac, Chrome also needs permission to use Bluetooth. If no devices show up, allow it in **System Settings → Privacy & Security → Bluetooth** and restart Chrome.

Without a trainer, click **Simulate** instead.

**3. Ride**

Set your FTP at the top right, choose a workout or a route, and click **Start ride**.

### The coach

In a workout, he announces each block, and the road climbs when the pace goes up. **Let the coach decide** makes up a workout for the minutes you choose. On a route, he asks for a power that suits the slope, but the trainer still follows the road only.

He speaks with a voice installed on your computer, so nothing is sent anywhere. Without a local English voice, you only see what he says. To hear the insults without a trainer, click **Simulate**, start a ride and click **Slack off**.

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

Rides are saved in the `rides` folder and your Intervals.icu key in `~/.config/vibe-ride`. Git ignores the first, and the second is outside the project.

When you plan a route, the places you enter are sent to [Photon](https://photon.komoot.io) and to [BRouter](https://brouter.de) or [Valhalla](https://valhalla.github.io/valhalla/). If you import a track without elevation, its coordinates are sent to [Open-Meteo](https://open-meteo.com).

The map of a route is loaded from [OpenStreetMap](https://www.openstreetmap.org) when you open the route or ride it, so its servers see which area you look at. Without internet, you still see the shape of the route.

## Licence

The code is available under the [MIT licence](LICENSE).

The exception is the included routes in [`public/routes`](public/routes). Their roads are map data [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/) and routed with [BRouter](https://brouter.de). Their heights were read from these open terrain models at points along the road and rounded. The Italian ones were also smoothed:

| Routes | Heights | Licence |
| --- | --- | --- |
| Alpe d'Huez, Mont Ventoux, Tourmalet, Galibier | [RGE ALTI](https://www.data.gouv.fr/datasets/rge-alti-r), IGN France, read on 28 December 2026 | [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/) |
| Stelvio, Mortirolo, Monte Zoncolan, Sella Ronda | [TINITALY 1.1](https://doi.org/10.13127/tinitaly/1.1), Tarquini et al., INGV | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Angliru, Sa Calobra | MDT05, [CC BY 4.0 scne.es](https://www.scne.es) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Gotthard Pass | © [swisstopo](https://www.swisstopo.admin.ch) | [Free use with credit](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) |

Vibe Ride is an independent project, not affiliated with Zwift, Intervals.icu or any other company named here.
