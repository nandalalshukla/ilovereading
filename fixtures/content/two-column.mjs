// Original text written for this fixture. The measurements are invented.
export const title = 'Drying Times of Hand-Folded Paper Boats in Still and Moving Air';
export const author = 'A synthetic study by the Fixture Workshop';
export const abstract = 'Paper boats lose their shape when they stay wet. We folded sixty small boats from three kinds of paper, soaked each one for a minute, and mea~sured how long it took to dry in still air and in a gentle draught. Thin paper dried first in every trial, but it also sagged the most. A light wax coat~ing halved the water that a boat took up and made the choice of paper less impor~tant.';

/** Column content in reading order. */
export const body = [
  { type: 'heading', text: '1 Introduction' },
  { type: 'paragraph', text: 'A folded boat is a simple object with a surpris~ingly short career. It floats until the fibres at the water~line soften, and then the hull opens along its low~est crease. Most guides to paper fold~ing mention this in one sentence and recom~mend a fresh sheet.' },
  { type: 'paragraph', text: 'We wanted to know whether a boat could be dried and used again. The question matters to any~one who runs a pond-side activity for children, where paper is cheap but patience is not. It also makes a conve~nient model for thin, layered materials that absorb water from one side.' },
  { type: 'heading', text: '2 Method' },
  { type: 'paragraph', text: 'Each boat was folded from a square sheet with sides of twelve centimetres. The same person folded every boat, using a flat ruler to press the creases. We weighed each boat dry, soaked it for sixty seconds, let it drip for ten, and weighed it again.' },
  { type: 'paragraph', text: 'Drying took place on a wire rack. In the still con~dition the rack stood in a closed cabinet. In the moving con~dition a small fan pushed air across it at walking pace. We recorded the mass every two minutes until three read~ings agreed.' },
  { type: 'paragraph', text: 'We describe the loss of water with a simple first-order model, in which the rate depends only on the water that remains.' },
  { type: 'equation', tokens: ['r', '=', 'k', 'w', '2', 'a'] },
  { type: 'paragraph', text: 'Here the rate r grows with the square of the wetted share w, and a is the open area of the hull. The constant k collects every~thing we did not control, inclu~ding the weather.' },
  { type: 'paragraph', text: 'Before each session we checked three things.' },
  { type: 'listItem', text: '• The rack was dry and level.' },
  { type: 'listItem', text: '• The balance returned to zero after a boat was lifted away from it.' },
  { type: 'listItem', text: '• The cabinet door had been closed for an hour.' },
  { type: 'heading', text: '3 Results' },
  { type: 'paragraph', text: 'Thin paper dried fastest in both con~ditions. Table 1 lists the mean time to reach a steady mass. The fan shortened every time by about a third, and the order of the papers did not change.' },
  { type: 'caption', text: 'Table 1. Mean drying time in minutes.' },
  {
    type: 'table',
    rows: [['Paper', 'Still', 'Fan'], ['Tissue', '14', '9'], ['Office', '26', '17'], ['Card', '41', '28']],
  },
  { type: 'paragraph', text: 'The spread within each group was small. The slowest tissue boat still finished before the fastest office boat, so we did not need a formal test to separate them. Card was the least predict~able, because its folds trapped a bead of water that some~times escaped all at once.' },
  { type: 'paragraph', text: 'Waxed boats behaved differently. They took up roughly half as much water, and what they did take up sat on the surface. Figure 1 compares the water held by plain and waxed boats after the same minute of soaking.' },
  { type: 'figure', labels: ['0', '4', '8', 'Plain', 'Waxed'] },
  { type: 'caption', text: 'Figure 1. Water held after one minute, in grams.' },
  { type: 'paragraph', text: 'Shape was a separate matter. Tissue boats dried quickly but leaned to one side after~wards, and eleven of the twenty would not float upright a second time. Office paper kept its creases best. Card kept its shape but cracked along the keel.' },
  { type: 'heading', text: '4 Discussion' },
  { type: 'paragraph', text: 'If a boat only has to sail once, any paper will do. If it has to sail again, office paper with a thin coat of wax is the best com~promise that we found. It dries in the time it takes to eat a sandwich, and it remem~bers how it was folded.' },
  { type: 'paragraph', text: 'Our trial had clear limits. We used one fold, one size, and one pond’s worth of tap water. Salt water would leave crystals in the fibres, and a larger hull would bend under its own weight. We also made no attempt to mea~sure how much a passen~ger, such as a pebble, would change the result.' },
  { type: 'paragraph', text: 'A follow-up study could replace the wire rack with a wind~owsill, which is where most boats are really dried. Until then, we suggest folding two boats and sailing them in turn.' },
  { type: 'heading', text: 'Acknowledgements' },
  { type: 'paragraph', text: 'We thank the owner of the fan. No boats were kept wet for longer than was neces~sary.' },
];
