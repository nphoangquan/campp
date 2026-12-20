import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

/**
 * Every Phosphor icon ships all six weights; Camp draws only bold and fill (components/ui/icons.tsx
 * allows nothing else), so the other four are dropped from each icon. That's most of the icon
 * code in the first download.
 */
export function phosphorWeights(keep = ['bold', 'fill']): Plugin {
  const drop = ['thin', 'light', 'regular', 'duotone'].filter((w) => !keep.includes(w));
  const entry = new RegExp(`\\n  \\[\\n    "(${drop.join('|')})",[\\s\\S]*?\\n  \\],?`, 'g');
  return {
    name: 'camp-phosphor-weights',
    enforce: 'pre',
    transform(code, id) {
      if (!/@phosphor-icons[\\/]react[\\/]dist[\\/]defs[\\/]/.test(id)) return null;
      const out = code.replace(entry, '');
      // a weight we draw went missing (the package changed shape): fail loudly, never ship blank icons
      for (const w of keep) if (!out.includes(`"${w}"`)) throw new Error(`phosphorWeights: no "${w}" left in ${id}`);
      return { code: out, map: null };
    },
  };
}

export default defineConfig({
  plugins: [phosphorWeights(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
});
