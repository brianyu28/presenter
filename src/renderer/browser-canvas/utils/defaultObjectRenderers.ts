import { ThreeObjectType } from "../../../3d/objects/ThreeObjectType";
import { COMPUTED_OBJECT_RENDERER } from "../../../computed/defineObject";
import { ObjectType } from "../../../types/ObjectType";
import { renderArrow } from "../objects/renderArrow";
import { renderCircle } from "../objects/renderCircle";
import { renderComputed } from "../objects/renderComputed";
import { renderDimming } from "../objects/renderDimming";
import { renderEquation } from "../objects/renderEquation";
import { renderGroup } from "../objects/renderGroup";
import { renderImage } from "../objects/renderImage";
import { renderLine } from "../objects/renderLine";
import { renderMask } from "../objects/renderMask";
import { renderPath } from "../objects/renderPath";
import { renderPolygon } from "../objects/renderPolygon";
import { renderRectangle } from "../objects/renderRectangle";
import { renderSvg } from "../objects/renderSvg";
import { renderText } from "../objects/renderText";
import { renderThreeScene } from "../objects/renderThreeScene";
import { renderVideo } from "../objects/renderVideo";
import { renderWebView } from "../objects/renderWebView";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";

type ObjectRendererMap = Record<
  ObjectType | typeof ThreeObjectType.SCENE | typeof COMPUTED_OBJECT_RENDERER,
  BrowserCanvasObjectRenderer<any>
>;

export const DEFAULT_OBJECT_RENDERERS: ObjectRendererMap = {
  [ObjectType.ARROW]: renderArrow,
  [ObjectType.CIRCLE]: renderCircle,
  [ObjectType.DIMMING]: renderDimming,
  [ObjectType.EQUATION]: renderEquation,
  [ObjectType.GROUP]: renderGroup,
  [ObjectType.IMAGE]: renderImage,
  [ObjectType.LINE]: renderLine,
  [ObjectType.LIVE_INPUT]: () => {},
  [ObjectType.MASK]: renderMask,
  [ObjectType.PATH]: renderPath,
  [ObjectType.POLYGON]: renderPolygon,
  [ObjectType.RECTANGLE]: renderRectangle,
  [ObjectType.SLIDE_OBJECT]: () => {},
  [ObjectType.SVG]: renderSvg,
  [ObjectType.TEXT]: renderText,
  [ObjectType.VIDEO]: renderVideo,
  [ObjectType.WEB_VIEW]: renderWebView,
  [ThreeObjectType.SCENE]: renderThreeScene,
  [COMPUTED_OBJECT_RENDERER]: renderComputed,
};
