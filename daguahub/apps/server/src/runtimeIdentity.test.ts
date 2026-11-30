import { describe, expect, it } from "vitest";
import {
  DEFAULT_HUB_PORT,
  MAX_HUB_PORT,
  MIN_HUB_PORT,
  hubHostHeader,
  hubOrigin,
  resolveHubPort,
} from "./runtimeIdentity.js";

describe("resolveHubPort", () => {
  it("没设环境变量时用默认端口", () => {
    const resolved = resolveHubPort({});
    expect(resolved.port).toBe(DEFAULT_HUB_PORT);
    expect(resolved.source).toBe("默认值");
    expect(resolved.raw).toBeUndefined();
  });

  it("接受合法的自定义端口，并标明来源", () => {
    const resolved = resolveHubPort({ DAGUAHUB_PORT: " 8766 " });
    expect(resolved.port).toBe(8766);
    expect(resolved.source).toBe("环境变量 DAGUAHUB_PORT");
    expect(resolved.raw).toBe("8766");
  });

  it("非数字时报错，并把实际值带出来", () => {
    expect(() => resolveHubPort({ DAGUAHUB_PORT: "abc" })).toThrow(/"abc"/);
    expect(() => resolveHubPort({ DAGUAHUB_PORT: "abc" })).toThrow(/DAGUAHUB_PORT 的值无效/);
  });

  it("越界时报错并写明区间", () => {
    expect(() => resolveHubPort({ DAGUAHUB_PORT: String(MIN_HUB_PORT - 1) })).toThrow(
      new RegExp(`${MIN_HUB_PORT}–${MAX_HUB_PORT}`),
    );
    expect(() => resolveHubPort({ DAGUAHUB_PORT: String(MAX_HUB_PORT + 1) })).toThrow(
      new RegExp(`"${MAX_HUB_PORT + 1}"`),
    );
  });

  it("小数也按无效处理", () => {
    expect(() => resolveHubPort({ DAGUAHUB_PORT: "8765.5" })).toThrow(/"8765\.5"/);
  });
});

describe("hubOrigin / hubHostHeader", () => {
  it("按传入端口拼出回环地址与 Host 头", () => {
    expect(hubOrigin(9000)).toBe("http://127.0.0.1:9000");
    expect(hubHostHeader(9000)).toBe("127.0.0.1:9000");
  });
});
