import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useLibrary, thumbUrl, visiblePhotos } from "@/core/store/library";

/** `openOnClick`: in Develop a single click switches the edited photo. */
export function Filmstrip({ onOpen, openOnClick = false }: { onOpen?: (id: string) => void; openOnClick?: boolean }) {
  const photos = useLibrary(s => s.photos);
  const filters = useLibrary(s => s.filters);
  const sort = useLibrary(s => s.sort);
  const collections = useLibrary(s => s.collections);
  const expandedStacks = useLibrary(s => s.expandedStacks);
  const activeId = useLibrary(s => s.activeId);
  const setActive = useLibrary(s => s.setActive);
  const [, navigate] = useLocation();
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [width, setWidth] = useState(800);
  const itemWidth = 86;
  const gap = 4;
  const items = useMemo(
    () => visiblePhotos({ photos, filters, sort, collections, expandedStacks }),
    [photos, filters, sort, collections, expandedStacks]
  );
  const visibleCount = Math.ceil(width / (itemWidth + gap)) + 8;
  const start = Math.max(0, Math.floor(scrollLeft / (itemWidth + gap)) - 4);
  const end = Math.min(items.length, start + visibleCount);

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const resize = () => setWidth(node.clientWidth);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const node = scroller.current;
    if (!node || !activeId) return;
    const index = items.findIndex(photo => photo.id === activeId);
    if (index < 0) return;
    const left = index * (itemWidth + gap);
    if (left < node.scrollLeft) node.scrollLeft = left;
    else if (left + itemWidth > node.scrollLeft + node.clientWidth)
      node.scrollLeft = left - node.clientWidth + itemWidth;
  }, [activeId, items]);

  return (
    <div
      ref={scroller}
      className="h-20 overflow-x-auto overflow-y-hidden bg-panel border-t border-border"
      onScroll={event => setScrollLeft(event.currentTarget.scrollLeft)}
      aria-label="Filmstrip"
    >
      <div
        className="relative h-full"
        style={{ width: Math.max(0, items.length * (itemWidth + gap)), minWidth: "100%" }}
      >
        <div className="absolute inset-y-0 flex gap-1" style={{ left: start * (itemWidth + gap) }}>
          {items.slice(start, end).map(photo => (
            <FilmstripItem
              key={photo.id}
              photo={photo}
              active={photo.id === activeId}
              onActivate={() => {
                setActive(photo.id);
                if (!openOnClick) return;
                if (onOpen) onOpen(photo.id);
                else navigate(`/develop/${photo.id}`);
              }}
              onOpen={() => (onOpen ? onOpen(photo.id) : navigate(`/develop/${photo.id}`))}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function FilmstripItem({
  photo,
  active,
  onActivate,
  onOpen,
}: {
  photo: ReturnType<typeof useLibrary.getState>["photos"][number];
  active: boolean;
  onActivate: () => void;
  onOpen: () => void;
}) {
  const version = useLibrary(s => s.thumbVersion[photo.id] ?? 0);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void thumbUrl(photo, version).then(value => {
      if (alive) setUrl(value);
    });
    return () => {
      alive = false;
    };
  }, [photo, version]);
  return (
    <button
      type="button"
      className={`relative h-[70px] w-[86px] shrink-0 overflow-hidden rounded-sm border bg-panel-2 text-left ${active ? "border-primary ring-1 ring-primary" : "border-border/70"}`}
      onClick={onActivate}
      onDoubleClick={onOpen}
      title={photo.fileName}
      aria-label={`Open ${photo.fileName}`}
    >
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        <span className="block h-full w-full animate-pulse bg-muted" />
      )}
      <span className="absolute inset-x-0 bottom-0 truncate bg-black/70 px-1 py-0.5 text-[9px] text-white">
        {photo.fileName}
      </span>
      {photo.flag === "pick" && (
        <span className="absolute left-1 top-1 text-[10px] text-primary">●</span>
      )}
    </button>
  );
}
