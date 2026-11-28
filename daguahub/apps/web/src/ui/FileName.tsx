import type { CSSProperties } from "react";

/**
 * 文件名截断：只让「主干」出省略号，扩展名永远留在末尾。
 *
 * 直接对整串 `text-overflow: ellipsis` 时，`001_S01_校门口_白天.png` 会变成
 * `001_S01_校门口_白…`，用户根本分不清是 png 还是 mp4。这里把扩展名拆成独立的一格、
 * 不参与收缩，主干自己省略。
 */
const EXTENSION = /(\.[a-z0-9]{1,8})$/i;

export function splitFileName(name: string): [stem: string, extension: string] {
  const match = EXTENSION.exec(name);
  if (!match || match.index <= 0) return [name, ""];
  return [name.slice(0, match.index), match[1]];
}

export function FileName({
  name,
  className,
  style,
}: {
  name: string;
  className?: string;
  style?: CSSProperties;
}) {
  const [stem, extension] = splitFileName(name);
  if (!extension) {
    return (
      <span className={className} style={style} title={name}>
        {name}
      </span>
    );
  }
  return (
    <span className={className ? `dg-file-name ${className}` : "dg-file-name"} style={style} title={name}>
      <span className="dg-file-stem">{stem}</span>
      <span className="dg-file-ext">{extension}</span>
    </span>
  );
}
