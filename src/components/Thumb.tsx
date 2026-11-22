import { useState } from "react";
import { t } from "../i18n";

type ThumbProps = {
  src: string | null;
  alt: string;
  fit?: "cover" | "contain";
  eager?: boolean;
  className?: string;
};

// Remount on every src so a new image never shows the previous one's state.
export function Thumb(props: ThumbProps) {
  return <ThumbFrame key={props.src ?? ""} {...props} />;
}

function ThumbFrame({ src, alt, fit = "cover", eager = false, className }: ThumbProps) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">(src ? "loading" : "failed");
  const loading = eager ? "eager" : "lazy";

  return (
    <div className={`thumb thumb-${fit}${className ? ` ${className}` : ""}`} data-state={state}>
      {src && state !== "failed" ? (
        <>
          {fit === "contain" && (
            <img className="thumb-backdrop" src={src} alt="" aria-hidden="true" loading={loading} decoding="async" />
          )}
          <img
            className="thumb-img"
            src={src}
            alt={alt}
            loading={loading}
            decoding="async"
            onLoad={() => setState("loaded")}
            onError={() => setState("failed")}
          />
        </>
      ) : (
        <span className="thumb-fallback">{t("library.noPreview")}</span>
      )}
    </div>
  );
}
