// The routes that come with the app, as .gpx files in public/routes. Roads are from OpenStreetMap and heights
// from open terrain models, because the licence of BRouter's own heights is unclear. Licences are listed in the README.

const IGN = 'heights © IGN France, RGE ALTI';
const TINITALY = 'heights from TINITALY 1.1 (INGV), CC BY 4.0';
const MDT = 'heights from MDT05, CC BY 4.0 scne.es';
const SWISSTOPO = 'heights © swisstopo';

const route = (id: string, places: string, heights: string) =>
  ({ id, via: `${places}. Map data © OpenStreetMap contributors, ${heights}.` });

export const LIBRARY = [
  route('sella-ronda', 'Corvara → Passo Gardena → Passo Sella → Passo Pordoi → Arabba → Passo Campolongo → Corvara', TINITALY),
  route('alpe-dhuez', 'Le Bourg-d’Oisans → Alpe d’Huez', IGN),
  route('mont-ventoux', 'Bédoin → Mont Ventoux', IGN),
  route('tourmalet', 'Luz-Saint-Sauveur → Barèges → Col du Tourmalet', IGN),
  route('galibier', 'Saint-Michel-de-Maurienne → Col du Télégraphe → Valloire → Col du Galibier', IGN),
  route('stelvio', 'Prato allo Stelvio → Trafoi → Stelvio Pass', TINITALY),
  route('mortirolo', 'Mazzo di Valtellina → Mortirolo Pass', TINITALY),
  route('zoncolan', 'Ovaro → Monte Zoncolan', TINITALY),
  route('angliru', 'La Vega → Alto de l’Angliru', MDT),
  route('sa-calobra', 'Sa Calobra → Coll dels Reis', MDT),
  route('puig-major', 'Sóller → Mirador de ses Barques → Túnel de Monnàber', MDT),
  route('gotthard-tremola', 'Airolo → Val Tremola → Gotthard Pass', SWISSTOPO),
];
