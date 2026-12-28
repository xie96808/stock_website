// Coordinates in the native 941 × 1672 office illustration. Only static SVG shapes go here.
const crown =
  '<path fill="#efaa31" d="M4 12L29 32 51 4 72 32 98 12 88 61Q49 56 13 61Z"/><path d="M13 49Q50 44 90 49" stroke="#fff6a8" stroke-width="6"/><path fill="#e24f31" d="M50 20L60 31 49 42 40 31Z"/><g fill="#ffdf6e"><circle cx="4" cy="11" r="5"/><circle cx="51" cy="5" r="5"/><circle cx="98" cy="11" r="5"/></g>';
const phones =
  '<path d="M6 77C-4-17 101-20 98 77" stroke="#463124" stroke-width="11"/><path d="M6 63C5-10 95-12 98 63" stroke="#e0aa57" stroke-width="5"/><path fill="#4d697e" d="M0 53q12-9 18 0l4 30q-8 9-18 3ZM87 55q11-11 17-3v30q-7 7-16 2Z"/><path d="M9 56L13 82M96 58V77" stroke="#afc3c4"/>';
const bud =
  '<path d="M49 71Q49 33 27 18M48 56Q55 23 78 18" stroke="#4d7549" stroke-width="7"/><path fill="#9cb846" d="M42 37Q8 42 3 7Q37 1 42 37ZM55 37Q60 3 97 6Q91 42 55 37Z"/>';
const pot =
  '<path fill="#df8958" d="M12 53L88 52 78 94Q54 101 24 94Z"/><path fill="#f8b569" d="M8 47H92V60H8Z"/><path stroke="#f6ce90" d="M26 69L30 85M36 70L39 80"/>';
const bear =
  '<path fill="#fff4cb" d="M17 52Q-4 24 19 3L40 15Q50 12 61 15L83 4Q96 26 82 48Q101 60 86 95H18Q8 89 15 65Q3 70 2 37Q6 27 15 35Z"/><path d="M27 31Q32 25 38 31M60 31Q66 25 71 31M42 39Q50 46 57 39M11 43H3"/><path d="M22 53Q45 63 80 51" stroke="#cb4b24" stroke-width="7"/><ellipse fill="#f1b944" cx="51" cy="76" rx="16" ry="20"/><path d="M51 64V87M41 70H60M41 78H60"/>';
const cactus =
  '<path fill="#6c9c60" d="M41 49V39Q12 43 12 23Q18 10 24 24Q25 32 39 29V11Q50-7 61 11V31Q76 36 76 20Q93 14 88 35Q82 43 60 42V50Z"/>' +
  pot;
const bull =
  '<path fill="#e7a834" d="M21 36Q1 32 5 3Q19 25 36 19H64Q84 23 96 3Q99 25 78 36Q91 47 76 68L84 90H16L24 66Q9 55 21 36Z"/><ellipse cx="50" cy="59" rx="29" ry="17" fill="#ffda75"/><path stroke-width="6" d="M31 35L34 36M66 36L69 35M38 58V61M62 58V61"/><path d="M31 11L45 4M17 85H81" stroke="#fff1a4"/>';
const shades = ["", "#162536", "#df648e", "#3a99bb"];
function glasses(i) {
  return (
    '<g fill="' +
    shades[i] +
    '" fill-opacity="' +
    (i === 1 ? 0.91 : 0.52) +
    '"><ellipse cx="22" cy="28" rx="22" ry="23"/><ellipse cx="78" cy="28" rx="21" ry="23"/><path d="M44 27Q50 21 56 27"/></g><path stroke="#fff" opacity=".65" d="M9 24L20 13M14 30L26 18M67 25L77 15"/>'
  );
}
function cup(i) {
  return (
    '<path fill="' +
    ["", "#ffd771", "#8ab57c", "#cf5638"][i] +
    '" d="M18 19Q51 9 92 19L90 87Q49 108 17 86L13 72Q-13 68 1 35L17 31Z"/><ellipse cx="55" cy="20" rx="38" ry="11" fill="#ffedc5"/><ellipse cx="55" cy="22" rx="30" ry="7" fill="' +
    ["", "#eaac35", "#558453", "#6d3925"][i] +
    '"/><path stroke="#ffebae" d="M23 37L24 74"/><path d="M54 76Q19 48 46 49L54 55Q63 41 72 54Q75 63 54 76Z" fill="#ffdfbb"/>' +
    (i === 1 ? '<path stroke="#467461" stroke-width="6" d="M65 22L73 -4H86"/>' : "")
  );
}
const heads = ["", crown, phones, bud],
  trinkets = ["", bear, cactus, bull];
export function icon(k, i) {
  if (k === 0)
    return (
      '<circle cx="50" cy="50" r="43" fill="' +
      ["#aad4dd", "#f6af74", "#3a5078", "#b4c7d2"][i] +
      '"/><circle cx="52" cy="41" r="21" fill="' +
      (i === 2 ? "#fff3b6" : "#ffda62") +
      '"/>' +
      (i === 2
        ? '<circle cx="61" cy="32" r="18" fill="#3a5078" stroke="none"/>'
        : '<path fill="white" d="M13 64Q9 50 29 52Q36 35 50 55Q76 54 70 67Z"/>') +
      (i === 3 ? '<path d="M25 73L20 82M40 73L35 82M55 73L50 82" stroke="#4686bc"/>' : "")
    );
  if (i === 0) return '<circle cx="50" cy="50" r="34" stroke-dasharray="5 6"/><path d="M28 72L72 28"/>';
  return k === 1
    ? heads[i]
    : k === 2
      ? '<g transform="translate(0 20)">' + glasses(i) + "</g>"
      : k === 3
        ? cup(i)
        : trinkets[i];
}
export function paint(room, a) {
  let [sky, head, eyes, mug, obj] = a;
  room.dataset.sky = sky;
  let pieces = "";
  function put(x, y, z, part, deg = 0) {
    pieces +=
      '<g transform="translate(' + x + " " + y + ") rotate(" + deg + ") scale(" + z + ')">' + part + "</g>";
  }
  if (sky)
    put(
      -10,
      0,
      1.06,
      '<g stroke="none"><path fill="' +
        ["", "#ffa060", "#1a355e", "#b2c6ce"][sky] +
        '" opacity=".48" d="M674 306L825 282L825 501L674 501ZM844 277L898 260V501L844 501Z"/>' +
        (sky === 2
          ? '<path fill="#fff5ad" d="M754 330a30 30 0 1 0 27 38q-40 5-27-38"/>' +
            Array.from(
              { length: 16 },
              (_, j) =>
                '<circle cx="' +
                (669 + j * 14) +
                '" cy="' +
                (335 + Math.sin(j * 7) * 27) +
                '" r="2.6" fill="white"/>',
            ).join("")
          : sky === 1
            ? '<circle cx="753" cy="378" r="37" fill="#ffebaa"/>'
            : Array.from(
                { length: 24 },
                (_, j) =>
                  '<path d="M' +
                  (671 + j * 10) +
                  " " +
                  (330 + ((j * 17) % 133)) +
                  'l-6 18" stroke="#ecf8ff"><animateTransform attributeName="transform" type="translate" from="0 -12" to="-8 18" dur=".7s" begin="-' +
                  j * 0.11 +
                  's" repeatCount="indefinite"/></path>',
              ).join("")) +
        "</g>",
    );
  if (head) put(...[[0], [344, 446, 1.54, crown, 6], [278, 469, 2.37, phones, 7], [363, 446, 1.45, bud, 6]][head]);
  if (eyes) put(391, 609, 1.33, glasses(eyes), 9);
  if (mug) put(174, 872, 1.51, cup(mug));
  if (obj) put(206, 229, 1.18, trinkets[obj]);
  room.querySelector(".desk-ink").innerHTML =
    '<svg preserveAspectRatio="none" viewBox="0 0 941 1672" stroke="#503721" stroke-width="3.2" fill="none" stroke-linejoin="round" stroke-linecap="round"><defs><filter id="desk-grain-' +
    (room.classList.contains("desk-preview") ? "preview" : "home") +
    '" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence baseFrequency=".5" numOctaves="2" type="fractalNoise" result="grain"/><feDisplacementMap in="SourceGraphic" in2="grain" scale="2.5"/></filter></defs><g filter="url(#desk-grain-' +
    (room.classList.contains("desk-preview") ? "preview" : "home") +
    ')">' +
    pieces +
    "</g></svg>";
}
