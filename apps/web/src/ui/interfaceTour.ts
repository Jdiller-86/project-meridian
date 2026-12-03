const sections = [
  { id: 'overview', title: 'Your empire at a glance', targets: '.turn-counter, .topbar-stat, #current-research',
    text: 'The top bar shows the turn and year, your gold, and how much science you earn each turn. Select the research panel to choose a discovery.' },
  { id: 'map', title: 'The world map', targets: '#app canvas',
    text: 'Each diamond is a tile. Inspect it for terrain and yields, select a unit for orders, or select a city’s ribbon to manage it. Drag to pan. Pinch or scroll to zoom.' },
  { id: 'unit', title: 'The selected unit', targets: '#unit-bar',
    text: 'Check the name, health and moves of the unit you selected. Use the buttons below its name to give it an order.' },
  { id: 'minimap', title: 'Minimap and map layers', targets: '.minimap-dock',
    text: 'The minimap helps you find your way back to a city or a distant army. Use the buttons above it to show the grid, tile yields, resources, or map effects.' },
  { id: 'reference', title: 'Advice and reference', targets: '#btn-advisors, #btn-victory, #btn-diplomacy, #btn-codex',
    text: 'Advisors suggest what to do next. Victory tracks your goals, Diplomacy opens talks with other leaders, and the Codex explains the rules.' },
  { id: 'history', title: 'Event history', targets: '#btn-history',
    text: 'Open the chronicle to reread a battle result, discovery, or city report. Reports are grouped by turn and year.' },
  { id: 'turn', title: 'Your next action', targets: '#btn-end-turn',
    text: 'Follow the picture and label to the city, discovery or unit that needs you. When your orders are complete, the hourglass lets you end the turn. Select Orders to review the list or end early.' },
];

export async function showInterfaceTour(start: string, save: (progress: string) => Promise<void>) {
  const dialog = document.querySelector<HTMLDialogElement>('#interface-tour')!;
  const card = dialog.querySelector<HTMLElement>('.tour-card')!;
  const outline = dialog.querySelector<HTMLElement>('.tour-outline')!;
  const next = dialog.querySelector<HTMLButtonElement>('#tour-next')!;
  const back = dialog.querySelector<HTMLButtonElement>('#tour-back')!;
  const skip = dialog.querySelector<HTMLButtonElement>('#tour-skip')!;
  const description = dialog.querySelector<HTMLElement>('#tour-description')!;
  // Established and custom starting positions may have no unit to inspect.
  const steps = sections.filter(s => s.id !== 'unit' || document.querySelector('#unit-bar')!.getClientRects().length);
  let index = Math.max(0, steps.findIndex(s => s.id === start));

  function position() {
    const step = steps[index]!;
    const rects = [...document.querySelectorAll<HTMLElement>(step.targets)].filter(el => el.getClientRects().length)
      .map(el => el.getBoundingClientRect());
    let text = step.text;
    if (step.id === 'reference' && !document.getElementById('scenario-tracker')!.hidden)
      text = 'Open the scenario tracker on the map for your objectives and first orders. Advisors explain your options, Diplomacy opens talks, and the Codex explains the rules.';
    if (step.id === 'reference' && !rects.length) {
      rects.push(document.getElementById('btn-actions')!.getBoundingClientRect());
      text = 'Open Menu to find these tools. ' + text;
    }
    if (description.textContent !== text) description.textContent = text;
    const w = dialog.clientWidth, h = dialog.clientHeight;
    let x = Math.max(3, Math.min(...rects.map(r => r.left)) - 3);
    let y = Math.max(3, Math.min(...rects.map(r => r.top)) - 3);
    let right = Math.min(w - 3, Math.max(...rects.map(r => r.right)) + 3);
    let bottom = Math.min(h - 3, Math.max(...rects.map(r => r.bottom)) + 3);
    if (step.id === 'map') {
      const landscape = h <= 420 && w > h;
      x = w * (landscape ? .10 : .31); right = w * (landscape ? .35 : .69);
      y = h * .41; bottom = h * .59;
    }
    Object.assign(outline.style, { left: x + 'px', top: y + 'px', width: right - x + 'px', height: bottom - y + 'px' });
    card.style.removeProperty('max-height');
    const cw = card.offsetWidth, ch = card.offsetHeight, gap = 10;
    let left = (x + right - cw) / 2, top = (y + bottom - ch) / 2;
    if (bottom + ch + 2 * gap <= h) top = bottom + gap;
    else if (y >= ch + 2 * gap) top = y - ch - gap;
    else if (right + cw + 2 * gap <= w) left = right + gap;
    else if (x >= cw + 2 * gap) left = x - cw - gap;
    else {
      // On a short display keep the highlighted controls clear and let the note scroll.
      const above = y > h - bottom;
      card.style.maxHeight = Math.max(1, (above ? y : h - bottom) - 2 * gap) + 'px';
      top = above ? gap : bottom + gap;
    }
    card.style.left = Math.max(gap, Math.min(w - cw - gap, left)) + 'px';
    card.style.top = Math.max(gap, Math.min(h - card.offsetHeight - gap, top)) + 'px';
  }

  dialog.showModal();
  window.addEventListener('resize', position);
  try {
    while (index < steps.length) {
      const step = steps[index]!;
      dialog.dataset.section = step.id;
      dialog.querySelector('#tour-position')!.textContent = 'Map tour · ' + (index + 1) + ' of ' + steps.length;
      dialog.querySelector('#tour-title')!.textContent = step.title;
      next.textContent = index === steps.length - 1 ? 'Start playing' : 'Next';
      back.disabled = index === 0;
      position();
      const decision = new Promise<number>(resolve => {
        next.onclick = () => resolve(index + 1);
        back.onclick = () => resolve(index - 1);
        skip.onclick = () => resolve(steps.length);
        dialog.oncancel = e => { e.preventDefault(); resolve(steps.length); };
      });
      await save('tour:' + step.id);
      index = await decision;
      if (!index) next.focus();
    }
    await save('field:');
  } finally {
    window.removeEventListener('resize', position);
    dialog.close();
  }
}
