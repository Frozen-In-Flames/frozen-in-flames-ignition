// Frozen In Flames: Ignition — mount React islands into the Svelte shell.
import { createRoot } from 'react-dom/client';
import { MixerIsland, EffectsIsland, RackIsland } from './islands';

export function mountReactIslands(): void {
  const mixer = document.getElementById('mixer');
  if (mixer) createRoot(mixer).render(<MixerIsland />);
  const fx = document.getElementById('effectsReact');
  if (fx) createRoot(fx).render(<EffectsIsland />);
  const rack = document.getElementById('rackReact');
  if (rack) createRoot(rack).render(<RackIsland />);
}
