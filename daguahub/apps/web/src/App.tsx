import { ReactFlowProvider } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { CanvasWorkspace } from "./canvas/CanvasWorkspace";
import { TooltipProvider } from "./ui/Tooltip";

export default function App() {
  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={120}>
      <ReactFlowProvider>
        <CanvasWorkspace />
      </ReactFlowProvider>
    </TooltipProvider>
  );
}
