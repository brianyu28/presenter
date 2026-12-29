import { Arrow } from "../../../objects/Arrow";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";
import { addPptxLine } from "../utils/addPptxLine";

export const renderArrow: PowerPointObjectRenderer<Arrow> = (args) => {
  const { isArrowheadDoubled, isArrowheadFilled } = args.object;
  const arrowType = isArrowheadFilled ? "triangle" : "arrow";
  addPptxLine(args, {
    beginArrowType: isArrowheadDoubled ? arrowType : "none",
    endArrowType: arrowType,
  });
};
