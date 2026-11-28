import { ImageOff } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";

type Props = {
  /** 图片地址。变了会重置失败状态 —— React 会复用同一位置的组件实例。 */
  src: string;
  alt?: string;
  /** 占位要撑住的尺寸。不传就由调用方的 className / style 决定。 */
  width?: number;
  height?: number;
  className?: string;
  style?: CSSProperties;
  iconSize?: number;
  /** 悬停提示。默认「图片加载失败」。 */
  title?: string;
  /** 长列表里的缩略图给 lazy，别一次拉几十张。 */
  loading?: "lazy" | "eager";
  decoding?: "async" | "sync" | "auto";
  /** 外链图床（B 站封面那类）靠这个绕过防盗链，漏了图直接 403。 */
  referrerPolicy?: "no-referrer" | "origin" | "no-referrer-when-downgrade" | "origin-when-cross-origin" | "same-origin" | "strict-origin" | "strict-origin-when-cross-origin" | "unsafe-url";
};

/**
 * 用户素材的小尺寸预览：参考图 chip、@ 提及缩略图、待裁剪的舞台大图。
 *
 * 这些图来自刚选的文件或刚生成的结果 —— 文件被挪走、磁盘满、输出被清理都会坏。
 * 坏的时候浏览器那个破图标在深色卡片里跟「还在加载」长得一样，用户不知道要重选。
 * 这里统一换成图标占位，并按调用方给的尺寸撑住原来的框，避免布局跳动。
 *
 * 画布节点、资产库、素材中心那几处是各自的业务结构（要配合标题、元信息、
 * 选中态），各自处理，不走这个组件。
 */
export function SafeImg({
  src,
  alt = "",
  width,
  height,
  className,
  style,
  iconSize,
  title = "图片加载失败",
  loading,
  decoding,
  referrerPolicy,
}: Props) {
  const [broken, setBroken] = useState(false);

  // 换了图要重新试一次。没有这个，同一个 chip 位置换一张能用的图仍然显示占位。
  useEffect(() => {
    setBroken(false);
  }, [src]);

  if (broken) {
    return (
      <span
        className={`dg-img-broken${className ? ` ${className}` : ""}`}
        style={{ width, height, ...style }}
        title={title}
      >
        <ImageOff size={iconSize ?? 12} aria-hidden="true" />
        {/* 图标本身对读屏无意义，得有一句话说明这里是坏的。 */}
        <span className="dg-sr-only">{title}</span>
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      className={className}
      style={style}
      loading={loading}
      decoding={decoding}
      referrerPolicy={referrerPolicy}
      onError={() => setBroken(true)}
    />
  );
}
