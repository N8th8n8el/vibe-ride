// The routes that come with the app, as .gpx files in public/routes. Roads are from OpenStreetMap and heights
// from open terrain models, because the licence of BRouter's own heights is unclear. Licences are listed in the README.

const IGN = 'heights © IGN France, RGE ALTI';
const TINITALY = 'heights from TINITALY 1.1 (INGV), CC BY 4.0';
const MDT = 'heights from MDT05, CC BY 4.0 scne.es';
const SWISSTOPO = 'heights © swisstopo';
const COPERNICUS = 'heights from the Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved';

export type Terrain = 'easy' | 'rolling' | 'climb';
export interface Included { id: string; name: string; terrain: Terrain; via: string }
const route = (terrain: Terrain, id: string, name: string, places: string, heights: string): Included =>
  ({ id, name, terrain, via: `${places}. Map data © OpenStreetMap contributors, ${heights}.` });

export const LIBRARY = [
  route('climb', 'sella-ronda', 'Sella Ronda, Dolomites', 'Corvara → Passo Gardena → Passo Sella → Passo Pordoi → Arabba → Passo Campolongo → Corvara', TINITALY),
  route('climb', 'alpe-dhuez', "Alpe d'Huez, France", 'Le Bourg-d’Oisans → Alpe d’Huez', IGN),
  route('climb', 'mont-ventoux', 'Mont Ventoux from Bédoin, France', 'Bédoin → Mont Ventoux', IGN),
  route('climb', 'tourmalet', 'Col du Tourmalet from Luz-Saint-Sauveur, France', 'Luz-Saint-Sauveur → Barèges → Col du Tourmalet', IGN),
  route('climb', 'galibier', 'Col du Galibier via Télégraphe, France', 'Saint-Michel-de-Maurienne → Col du Télégraphe → Valloire → Col du Galibier', IGN),
  route('climb', 'stelvio', 'Stelvio Pass from Prato, Italy', 'Prato allo Stelvio → Trafoi → Stelvio Pass', TINITALY),
  route('climb', 'mortirolo', 'Mortirolo from Mazzo, Italy', 'Mazzo di Valtellina → Mortirolo Pass', TINITALY),
  route('climb', 'zoncolan', 'Monte Zoncolan from Ovaro, Italy', 'Ovaro → Monte Zoncolan', TINITALY),
  route('climb', 'angliru', 'Alto de l’Angliru, Spain', 'La Vega → Alto de l’Angliru', MDT),
  route('climb', 'sa-calobra', 'Sa Calobra, Mallorca, Spain', 'Sa Calobra → Coll dels Reis', MDT),
  route('climb', 'puig-major', 'Puig Major, Mallorca, Spain', 'Sóller → Mirador de ses Barques → Túnel de Monnàber', MDT),
  route('climb', 'gotthard-tremola', 'Gotthard Pass via Tremola, Switzerland', 'Airolo → Val Tremola → Gotthard Pass', SWISSTOPO),
  route('climb', 'izoard', "Col d'Izoard from Briançon, France", 'Briançon → Cervières → Col d’Izoard', IGN),
  route('climb', 'furka', 'Furka Pass from Andermatt, Switzerland', 'Andermatt → Realp → Furka Pass', SWISSTOPO),
  route('climb', 'teide-los-cristianos', 'Teide from Los Cristianos, Tenerife, Spain', 'Los Cristianos → Arona → Vilaflor → Cañadas del Teide', MDT),
  route('climb', 'teide-el-medano', 'Teide from El Médano, Tenerife, Spain', 'El Médano → Granadilla → Vilaflor → Cañadas del Teide', MDT),
  route('climb', 'teide-la-orotava', 'Teide from Puerto de la Cruz, Tenerife, Spain', 'Puerto de la Cruz → La Orotava → Aguamansa → El Portillo', MDT),
  route('climb', 'teide-la-esperanza', 'Teide from La Laguna, Tenerife, Spain', 'La Laguna → La Esperanza → Izaña → El Portillo', MDT),
  route('climb', 'teide-chio', 'Teide from Chío, Tenerife, Spain', 'Chío → Boca Tauce', MDT),
  route('rolling', 'masca', 'Masca and Buenavista, Tenerife, Spain', 'Santiago del Teide → Masca → Buenavista del Norte', MDT),
  route('rolling', 'tenerife-south-coast', 'South coast of Tenerife, Spain', 'Los Cristianos → Las Galletas → Los Abrigos → El Médano', MDT),
  route('rolling', 'cap-formentor', 'Cap Formentor, Mallorca, Spain', 'Port de Pollença → Far de Formentor', MDT),
  route('rolling', 'mallorca-west-coast', 'West coast of Mallorca, Spain', 'Andratx → Estellencs → Banyalbufar → Valldemossa → Deià → Sóller', MDT),
  route('rolling', 'riviera-nice-menton', 'Nice to Menton along the coast, France', 'Nice → Èze-sur-Mer → Monaco → Menton', IGN),
  route('easy', 'mallorca-bay-of-alcudia', 'Bay of Alcúdia, Mallorca, Spain', 'Port de Pollença → Alcúdia → Can Picafort → Son Serra de Marina', MDT),
  route('easy', 'lake-zurich', 'Around Lake Zurich, Switzerland', 'Zürich → Horgen → Rapperswil → Meilen → Zürich', SWISSTOPO),
  route('easy', 'waterland', 'Amsterdam, Marken and Edam, Netherlands', 'Amsterdam → Marken → Edam → Amsterdam', COPERNICUS),
  route('easy', 'annecy-lake', 'Around Lake Annecy, France', 'Annecy → Menthon → Doussard → Duingt → Annecy', IGN),
  route('easy', 'wachau', 'Wachau along the Danube, Austria', 'Krems → Dürnstein → Melk', COPERNICUS),
  route('easy', 'mallorca-plain', 'Plain of Mallorca, Spain', 'Can Picafort → Muro → Sineu → Petra → Can Picafort', MDT),
];
