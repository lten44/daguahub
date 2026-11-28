import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AssetsApp } from "./AssetsApp";
import { ThemeProvider } from "./theme";
import "./styles/index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <AssetsApp />
    </ThemeProvider>
  </StrictMode>,
);
