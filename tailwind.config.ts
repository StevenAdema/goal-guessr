import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: '#07152F',
        royal: '#123F9C',
        electric: '#008CFF',
        gold: '#FFD32A',
        goal: '#20D66B',
        miss: '#F43D4E',
      },
    },
  },
  plugins: [],
} satisfies Config;
