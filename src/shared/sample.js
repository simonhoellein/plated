import { normalizeRecipe } from './model.js';

// Shown in the Style panel while no recipe is selected. It uses every part of a card:
// a baking stage, ingredient groups, steps and tips.
export const SAMPLE_RECIPE = normalizeRecipe({
  id: 'sample',
  title: 'Apfelkuchen',
  type: 'baking',
  category: 'pastry',
  portions: { amount: '12', label: 'Stücke' },
  created: '2026-12-17',
  ingredients: {
    mode: 'table',
    groups: [
      {
        title: 'Teig',
        items: [
          { amount: '200', unit: 'g', name: 'Butter (weich)' },
          { amount: '150', unit: 'g', name: 'Zucker' },
          { amount: '1', unit: 'Pck', name: 'Vanillezucker' },
          { amount: '3', unit: '', name: 'Eier' },
          { amount: '250', unit: 'g', name: 'Mehl' },
          { amount: '2', unit: 'TL', name: 'Backpulver' },
          { amount: '1', unit: 'Prise', name: 'Salz' },
        ],
      },
      {
        title: 'Belag',
        items: [
          { amount: '4', unit: '', name: 'säuerliche Äpfel' },
          { amount: '1', unit: 'EL', name: 'Zitronensaft' },
          { amount: '2', unit: 'EL', name: 'Aprikosenkonfitüre' },
        ],
      },
    ],
  },
  baking: {
    stages: [
      { mode: 'top-bottom', temp: '180', duration: '40-45', durationUnit: 'min', rack: 'middle', preheat: true },
    ],
  },
  steps: [
    { text: 'Teig', heading: true },
    { text: 'Butter, Zucker und Vanillezucker schaumig schlagen, die Eier einzeln unterrühren' },
    { text: 'Mehl, Backpulver und Salz mischen und kurz unterheben' },
    { text: 'Belag', heading: true },
    { text: 'Äpfel schälen, vierteln, einschneiden und mit Zitronensaft beträufeln' },
    { text: 'Teig in die Form streichen, Äpfel darauf verteilen und backen' },
    { text: 'Konfitüre erwärmen und den warmen Kuchen damit bestreichen' },
  ],
  notes: 'Schmeckt am nächsten Tag noch besser.',
});
