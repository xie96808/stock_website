// Each rectangle is the visible part of one hand-drawn atlas cell, in source pixels.
// Leave the lens, cactus and bull cells on the first atlas. All new parts share one texture.
const pieces = [
  [29, 853, 389, 305],
  [837, 412, 378, 390],
  [428, 860, 419, 300],
  [27, 407, 280, 134],
  [335, 408, 279, 130],
  [648, 409, 274, 128],
  [21, 52, 375, 337],
  [416, 57, 396, 333],
  [820, 54, 398, 337],
  [844, 810, 374, 408],
  [367, 944, 203, 289],
  [638, 949, 274, 279],
  [26, 429, 405, 380],
  [430, 425, 375, 381],
  [844, 555, 227, 244],
  [1074, 586, 140, 193],
  [890, 410, 306, 210],
];
function sprite(id) {
  const atlas = [3, 4, 5, 10, 11].includes(id) ? "wardrobe" : "collection";
  return `<svg aria-hidden="true" viewBox="${pieces[id].join(" ")}"><image href="assets/desk/${atlas}.webp" width="1254" height="1254"/></svg>`;
}
function skyTile(n) {
  return `<i class="desk-sky" style="background-position:${(n % 3) * 50}% ${Math.floor(n / 3) * 100}%"></i>`;
}
export function icon(tab, i) {
  if (tab === 0) return skyTile(i);
  if (i === 0) return '<i class="desk-default" aria-hidden="true"></i>';
  return sprite([0, 0, 3, 6, 9][tab] + i - 1);
}
export function paint(room, [sky, head, eyes, mug, obj]) {
  room.dataset.sky = sky;
  const layers = [];
  function place(id, x, y, w, angle = 0, part = "") {
    layers.push(
      `<i class="desk-piece ${part}" style="left:${(100 * x) / 941}%;top:${(100 * y) / 1672}%;width:${(w / 941) * 100}%;transform:rotate(${angle}deg)">${sprite(id)}</i>`,
    );
  }
  if (sky) layers.push(`<div class="desk-window">${skyTile(sky)}<i></i></div>`);
  place(12, 600, 861, 171, -4, "desk-wood");
  place(13, 707, 874, 105, 10, "desk-mallet");
  if (head === 1) place(0, 337, 442, 155, 8);
  if (head === 2) {
    // Both pads share a centre line (y=625). The face hides the inside of the far pad.
    // Only the narrow headband, not the earcup, crosses the far ear.
    place(15, 457, 565, 87, 0, "desk-far");
    place(16, 302, 450, 213, 0, "desk-band");
    place(14, 253, 554, 132, 9, "desk-near");
  }
  if (head === 3) place(2, 346, 452, 134, -7);
  if (eyes) place(2 + eyes, 370, 616, 156, 9);
  if (mug) place(5 + mug, 160, 865, 175, -2);
  if (obj) place(8 + obj, 197, 222, 95);
  room.querySelector(".desk-ink").innerHTML = layers.join("");
}
