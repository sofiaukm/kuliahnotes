import JSZip from "jszip";

export type ParsedSlide = {
  idx: number;
  text: string;
  video: Blob | null;
};

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number(code))
    )
    .replace(/&amp;/g, "&");
}

function slideNumber(fileName: string): number | null {
  const match = /^ppt\/slides\/slide(\d+)\.xml$/.exec(fileName);
  return match ? Number(match[1]) : null;
}

async function readSlideXml(
  zip: JSZip,
  slidePath: string
): Promise<Document | null> {
  const xmlFile = zip.file(slidePath);
  if (!xmlFile) return null;
  const xmlText = await xmlFile.async("string");
  const parser = new DOMParser();
  return parser.parseFromString(xmlText, "application/xml");
}

async function readVideoBlob(zip: JSZip, mediaPath: string): Promise<Blob | null> {
  const mediaFile = zip.file(mediaPath);
  if (!mediaFile) return null;
  const arrayBuffer = await mediaFile.async("arraybuffer");
  return new Blob([arrayBuffer], { type: "video/mp4" });
}

export async function parsePptx(
  file: File,
  onProgress?: (current: number, total: number) => void
): Promise<ParsedSlide[]> {
  const zip = await JSZip.loadAsync(file);

  const slidePaths = Object.keys(zip.files)
    .map((name) => ({ name, num: slideNumber(name) }))
    .filter((entry): entry is { name: string; num: number } =>
      entry.num !== null
    )
    .sort((a, b) => a.num - b.num)
    .map((entry) => entry.name);

  const slides: ParsedSlide[] = [];

  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i];
    const idx = i + 1;
    onProgress?.(idx, slidePaths.length);

    const doc = await readSlideXml(zip, slidePath);
    if (!doc) continue;

    const text = Array.from(doc.getElementsByTagName("a:t"))
      .map((node) => node.textContent ?? "")
      .join(" ");

    const relsPath = `ppt/slides/_rels/slide${slideNumber(slidePath)}.xml.rels`;
    const relsFile = zip.file(relsPath);
    let video: Blob | null = null;

    if (relsFile) {
      const relsText = await relsFile.async("string");
      const relsDoc = new DOMParser().parseFromString(
        relsText,
        "application/xml"
      );

      for (const rel of Array.from(relsDoc.getElementsByTagName("Relationship"))) {
        const target = rel.getAttribute("Target") ?? "";
        const isVideo =
          target.startsWith("../media/") && target.toLowerCase().endsWith(".mp4");

        if (isVideo) {
          const mediaPath = target.replace("../", "ppt/");
          video = await readVideoBlob(zip, mediaPath);
          break;
        }
      }
    }

    slides.push({ idx, text: decodeXmlEntities(text), video });
  }

  return slides;
}
