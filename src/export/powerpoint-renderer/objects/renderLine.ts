import { Line } from "../../../objects/Line";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { addPptxLine } from "../utils/addPptxLine";

export const renderLine: PowerPointObjectRenderer<Line> = (args) => addPptxLine(args);
