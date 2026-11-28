export interface CubeLut {
  title: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  data: Float32Array;
}

const parseTriple = (tokens: string[], label: string): [number, number, number] => {
  if (tokens.length !== 3) throw new Error(`${label} must contain exactly three numeric values`);
  const numbers = tokens.map(Number);
  if (numbers.some(value => !Number.isFinite(value))) throw new Error(`${label} contains a non-numeric value`);
  return [numbers[0], numbers[1], numbers[2]];
};

export function parseCubeLut(text: string): CubeLut {
  let title = "Untitled LUT";
  let size: number | undefined;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const entries: number[] = [];
  let sawOneDimensional = false;

  for (const [lineNumber, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.replace(/\s*#.*$/, "").trim();
    if (!line) continue;
    const tokens = line.split(/\s+/);
    const directive = tokens[0].toUpperCase();
    if (directive === "TITLE") {
      const rawTitle = line.slice(tokens[0].length).trim();
      title = rawTitle.replace(/^['"]|['"]$/g, "") || title;
    } else if (directive === "LUT_1D_SIZE") {
      sawOneDimensional = true;
    } else if (directive === "LUT_3D_SIZE") {
      if (tokens.length !== 2 || !/^\d+$/.test(tokens[1])) throw new Error(`Invalid LUT_3D_SIZE on line ${lineNumber + 1}`);
      size = Number(tokens[1]);
      if (size < 2 || size > 65) throw new Error(`LUT_3D_SIZE must be between 2 and 65 (line ${lineNumber + 1})`);
    } else if (directive === "DOMAIN_MIN") {
      domainMin = parseTriple(tokens.slice(1), "DOMAIN_MIN");
    } else if (directive === "DOMAIN_MAX") {
      domainMax = parseTriple(tokens.slice(1), "DOMAIN_MAX");
    } else if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(tokens[0])) {
      if (tokens.length !== 3) throw new Error(`LUT entry on line ${lineNumber + 1} must contain three numbers`);
      const row = tokens.map(Number);
      if (row.some(value => !Number.isFinite(value))) throw new Error(`Invalid LUT entry on line ${lineNumber + 1}`);
      entries.push(...row);
    }
  }

  if (sawOneDimensional && size === undefined) throw new Error("1D LUTs are not supported; expected LUT_3D_SIZE");
  if (size === undefined) throw new Error("Missing LUT_3D_SIZE directive");
  const expected = size * size * size * 3;
  if (entries.length !== expected) throw new Error(`Wrong LUT entry count: expected ${expected / 3} RGB entries, got ${entries.length / 3}`);
  return { title, size, domainMin, domainMax, data: new Float32Array(entries) };
}

export function cubeTo2DTexture(lut: CubeLut): { width: number; height: number; pixels: Uint8Array } {
  const { size, data } = lut;
  const width = size * size;
  const pixels = new Uint8Array(width * size * 4);
  const toByte = (value: number): number => Math.round(Math.max(0, Math.min(1, value)) * 255);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const source = ((b * size + g) * size + r) * 3;
        const destination = (g * width + b * size + r) * 4;
        pixels[destination] = toByte(data[source]);
        pixels[destination + 1] = toByte(data[source + 1]);
        pixels[destination + 2] = toByte(data[source + 2]);
        pixels[destination + 3] = 255;
      }
    }
  }
  return { width, height: size, pixels };
}
