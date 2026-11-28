const shapes = {
  picker: 'M20 12a8 8 0 1 1-8-8 M8 13a4.5 4.5 0 0 0 7 2 M9 9h.01 M14 10h.01 M18 2v6 M15 5h6',
  sevenTV: 'M2.5 7.5h5.7L4.6 17 M9 7.5h5.2 M11.6 7.5V17 M15.5 7.5 18.4 17l2.9-9.5',
  betterTTV: 'M5 5.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4 3v-3H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z M8.5 10.5h.01 M15.5 10.5h.01 M9.8 13.5a3.5 3.5 0 0 0 4.4 0',
  channel: 'M9.5 4 7 20 M17 4l-2.5 16 M5 9h15 M4 15h15',
  global: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M3 12h18 M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z',
};

export function pickerIcon(icon: keyof typeof shapes): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.classList.add('tcl-picker-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', shapes[icon]);
  svg.append(path);
  return svg;
}
