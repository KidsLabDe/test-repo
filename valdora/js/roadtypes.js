// Shared by the world baker (Node) and the game. hw: half width of the asphalt, sw: sidewalk width,
// lanes: lanes per direction, v: traffic speed in m/s, grade: steepest allowed slope, rails: 0 none, 1 where it drops, 2 generous
export const ROAD = {
  pass:    { hw: 3.9, sw: 0,   lanes: 1, v: 15, grade: .115, rails: 2 },
  main:    { hw: 4.3, sw: 0,   lanes: 1, v: 20, grade: .09,  rails: 1 },
  highway: { hw: 9.4, sw: 0,   lanes: 2, v: 30, grade: .06,  rails: 1 },
  city:    { hw: 5.2, sw: 3.2, lanes: 1, v: 12, grade: .07,  rails: 0 },
  avenue:  { hw: 8.2, sw: 4.4, lanes: 2, v: 14, grade: .07,  rails: 0 },
  village: { hw: 3.6, sw: 1.7, lanes: 1, v: 9,  grade: .1,   rails: 0 },
  prom:    { hw: 7.2, sw: 5.2, lanes: 1, v: 12, grade: .05,  rails: 0 },
  track:   { hw: 6.6, sw: 0,   lanes: 0, v: 0,  grade: .07,  rails: 0 },
  dirt:    { hw: 3.1, sw: 0,   lanes: 0, v: 0,  grade: .14,  rails: 0 },
  runway:  { hw: 21,  sw: 0,   lanes: 0, v: 0,  grade: .01,  rails: 0 },
};
export const FLAG = { railL: 1, railR: 2, wallL: 4, wallR: 8, bridge: 16, chevL: 32, chevR: 64 };
// Places with a levelled yard next to a road: kind, road (nodes a-b), position 0..1, side (+1/-1, 'lake'), width along the road, depth
export const LAND = [
  ['gas', 'c30', 'h2', .55, 1, 46, 30], ['gas', 'E1', 'E2', .4, 1, 46, 30], ['gas', 'L3b', 'L3', .5, 1, 44, 28], ['garage', 'c00', 'h1', .16, 1, 44, 30], ['church', 'M1', 'v3', .52, -1, 34, 34], ['church', 'v1', 'v2', .5, 1, 34, 34],
  ['hut', 'P1', 'F1', .025, 1, 52, 26], ['view', 'L1', 'L0', .42, 'lake', 56, 16], ['view', 'L2', 'P1', .47, 1, 40, 16], ['jetty', 'L4', 'L1', .55, 'lake', 44, 18], ['light', 'C1', 'C2', .3, -1, 34, 26], ['stand', 'T0', 'T0', 0, 1, 130, 34], ['police', 'h2', 'M1', .06, 1, 46, 30],
];
