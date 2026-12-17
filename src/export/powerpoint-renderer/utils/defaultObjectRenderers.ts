import { ObjectType } from "../../../types/ObjectType";
import { SlideObject } from "../../../types/SlideObject";
import { renderArrow } from "../objects/renderArrow";
import { renderCircle } from "../objects/renderCircle";
import { renderGroup } from "../objects/renderGroup";
import { renderImage } from "../objects/renderImage";
import { renderLine } from "../objects/renderLine";
import { renderRectangle } from "../objects/renderRectangle";
import { renderText } from "../objects/renderText";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";

type ObjectRendererMap = Record<ObjectType, PowerPointObjectRenderer<any>>;

/** For objects that PowerPoint doesn't have its own version of. */
export const renderObjectAsImage: PowerPointObjectRenderer<SlideObject> = ({
  originalObject,
  opacity,
  renderAsImage,
  transform,
}) => renderAsImage(originalObject, transform, opacity);

export const DEFAULT_OBJECT_RENDERERS: ObjectRendererMap = {
  [ObjectType.ARROW]: renderArrow,
  [ObjectType.CIRCLE]: renderCircle,
  [ObjectType.EQUATION]: renderObjectAsImage,
  [ObjectType.GROUP]: renderGroup,
  [ObjectType.IMAGE]: renderImage,
  [ObjectType.LINE]: renderLine,
  [ObjectType.MASK]: renderObjectAsImage,
  [ObjectType.PATH]: renderObjectAsImage,
  [ObjectType.POLYGON]: renderObjectAsImage,
  [ObjectType.RECTANGLE]: renderRectangle,
  [ObjectType.SLIDE_OBJECT]: () => {},
  [ObjectType.SPOTLIGHT]: renderObjectAsImage,
  [ObjectType.SVG]: renderObjectAsImage,
  [ObjectType.TEXT]: renderText,
};
