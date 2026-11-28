import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ThemeProvider } from "./theme";
import { ConfirmProvider } from "./ui/ConfirmDialog";
import { initFieldValidity } from "./ui/fieldValidity";

// 把 :user-invalid 的视觉状态同步到 aria-invalid，并给页面挂一个 polite live region。
// 事件委托实现，后渲染的字段同样生效，所以入口处挂一次即可。
initFieldValidity();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <ConfirmProvider>
        <App />
      </ConfirmProvider>
    </ThemeProvider>
  </StrictMode>,
);
