// Standalone SVG tile asset manifest for Panda Pavilion.
// Swap any tile graphic by replacing its file in assets/svg/tiles/ without touching code.
export const ASSET_VERSION = "svg14";
export const TILE_SLUGS = [
  "dots-1", "dots-2", "dots-3", "dots-4", "dots-5", "dots-6", "dots-7", "dots-8", "dots-9",
  "bamboo-1", "bamboo-2", "bamboo-3", "bamboo-4", "bamboo-5", "bamboo-6", "bamboo-7", "bamboo-8", "bamboo-9",
  "char-1", "char-2", "char-3", "char-4", "char-5", "char-6", "char-7", "char-8", "char-9",
  "wind-east", "wind-south", "wind-west", "wind-north",
  "dragon-red", "dragon-green", "dragon-white",
  "season-spring", "season-summer", "season-autumn", "season-winter",
];
export const FACE_COUNT = TILE_SLUGS.length;

const NAMES = [
  "1 Dots", "2 Dots", "3 Dots", "4 Dots", "5 Dots", "6 Dots", "7 Dots", "8 Dots", "9 Dots",
  "1 Bamboo (Panda)", "2 Bamboo", "3 Bamboo", "4 Bamboo", "5 Bamboo", "6 Bamboo", "7 Bamboo", "8 Bamboo", "9 Bamboo",
  "1 Character", "2 Character", "3 Character", "4 Character", "5 Character", "6 Character", "7 Character", "8 Character", "9 Character",
  "East Wind", "South Wind", "West Wind", "North Wind",
  "Red Dragon", "Green Dragon", "White Dragon",
  "Spring", "Summer", "Autumn", "Winter",
];

// Engraved faces on mouse-driven computers only: iOS and other mobile browsers draw the SVG
// engrave filter at low resolution, so touch devices get the flat, sharp set.
const ENGRAVE = typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
export function faceUrl(f) {
  return "assets/svg/" + (ENGRAVE ? "tiles-engrave/" : "tiles/") + TILE_SLUGS[f % FACE_COUNT] + ".svg?v=" + ASSET_VERSION;
}
export function faceName(f) { return NAMES[f % FACE_COUNT]; }
export function faceSVG(f) {
  return '<img class="face-art" src="' + faceUrl(f) + '" alt="" draggable="false">';
}
export function backSVG() {
  return '<img class="face-art" src="assets/svg/tiles/back.svg?v=' + ASSET_VERSION + '" alt="" draggable="false">';
}
