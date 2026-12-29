import { COMPUTED_OBJECT_RENDERER } from "../../../computed/defineObject";
import { ObjectType } from "../../../types/ObjectType";
import { SlideObject } from "../../../types/SlideObject";
import { renderArrow } from "../objects/renderArrow";
import { renderCircle } from "../objects/renderCircle";
import { renderComputed } from "../objects/renderComputed";
import { renderGroup } from "../objects/renderGroup";
import { renderImage } from "../objects/renderImage";
import { renderLine } from "../objects/renderLine";
import { renderPath } from "../objects/renderPath";
import { renderRectangle } from "../objects/renderRectangle";
import { renderText } from "../objects/renderText";
import { renderVideo } from "../objects/renderVideo";
import { PowerPointObjectRenderer } from "../types/PowerPointObjectRenderer";

type ObjectRendererMap = Record<
  ObjectType | typeof COMPUTED_OBJECT_RENDERER,
  PowerPointObjectRenderer<any>
>;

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
  [ObjectType.DIMMING]: renderObjectAsImage,
  [ObjectType.EQUATION]: renderObjectAsImage,
  [ObjectType.GROUP]: renderGroup,
  [ObjectType.IMAGE]: renderImage,
  [ObjectType.LINE]: renderLine,
  [ObjectType.LIVE_INPUT]: () => {},
  [ObjectType.MASK]: renderObjectAsImage,
  [ObjectType.PATH]: renderPath,
  [ObjectType.POLYGON]: renderObjectAsImage,
  [ObjectType.RECTANGLE]: renderRectangle,
  [ObjectType.SLIDE_OBJECT]: () => {},
  [ObjectType.SVG]: renderObjectAsImage,
  [ObjectType.TEXT]: renderText,
  [ObjectType.VIDEO]: renderVideo,
  [ObjectType.WEB_VIEW]: renderObjectAsImage,
  [COMPUTED_OBJECT_RENDERER]: renderComputed,
};
