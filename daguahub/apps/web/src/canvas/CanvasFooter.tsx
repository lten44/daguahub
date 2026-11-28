import type { RefObject } from "react";
import { Lightbox } from "../Lightbox";

export interface CanvasFooterProps {
  uploadRef: RefObject<HTMLInputElement | null>;
  importRef: RefObject<HTMLInputElement | null>;
  onUpload: (file: File | undefined) => void;
  onImport: (file: File | undefined) => void;
  lightbox: { outputs: unknown[]; index: number } | null;
  onLightboxIndex: (index: number) => void;
  onLightboxClose: () => void;
}

/** 画布底部的隐藏文件输入与大图预览。 */
export function CanvasFooter(props: CanvasFooterProps) {
  return (
    <>
      <input
        ref={props.uploadRef}
        type="file"
        accept="image/*,video/*,audio/*"
        className="hidden"
        onChange={(event) => props.onUpload(event.target.files?.[0])}
      />
      <input
        ref={props.importRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => props.onImport(event.target.files?.[0])}
      />

      {props.lightbox && (
        <Lightbox
          outputs={props.lightbox.outputs as never[]}
          index={props.lightbox.index}
          onIndex={props.onLightboxIndex}
          onClose={props.onLightboxClose}
        />
      )}
    </>
  );
}
