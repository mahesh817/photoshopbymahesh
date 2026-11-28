export type ExportFormat = "jpeg" | "png" | "webp" | "avif";

export type ExportSettings = {
  format: ExportFormat;
  quality: number;
  resize: {
    mode: "none" | "long-edge" | "short-edge" | "pixels" | "percent";
    value: number;
    width?: number;
    height?: number;
    dontEnlarge: boolean;
  };
  outputSharpen: {
    target: "none" | "screen" | "matte" | "glossy";
    amount: "low" | "standard" | "high";
  };
  colorSpace: "srgb" | "display-p3";
  metadata: "all" | "copyright" | "none";
  copyright: string;
  watermark: {
    enabled: boolean;
    kind: "text" | "image";
    text: string;
    imageDataUrl?: string;
    position: "tl" | "tc" | "tr" | "cl" | "cc" | "cr" | "bl" | "bc" | "br";
    sizePct: number;
    opacity: number;
    marginPct: number;
    color: string;
    font: string;
    shadow: boolean;
  };
  filenameTemplate: string;
  zip: boolean;
};

export function defaultExportSettings(): ExportSettings {
  return {
    format: "jpeg",
    quality: 90,
    resize: {
      mode: "none",
      value: 100,
      dontEnlarge: true,
    },
    outputSharpen: {
      target: "none",
      amount: "standard",
    },
    colorSpace: "srgb",
    metadata: "all",
    copyright: "",
    watermark: {
      enabled: false,
      kind: "text",
      text: "",
      position: "br",
      sizePct: 5,
      opacity: 70,
      marginPct: 3,
      color: "#ffffff",
      font: "sans-serif",
      shadow: true,
    },
    filenameTemplate: "{name}",
    zip: false,
  };
}

export type ExportPhotoMeta = {
  name: string;
  captureTime?: number;
  rating: number;
  camera?: string;
  make?: string;
  model?: string;
  lens?: string;
  iso?: number;
  exposureTime?: number;
  fNumber?: number;
  focalLength?: number;
  caption?: string;
  keywords: string[];
};
