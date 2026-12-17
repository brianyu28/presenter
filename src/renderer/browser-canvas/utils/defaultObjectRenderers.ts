import { ThreeObjectType } from "../../../3d/objects/ThreeObjectType";
import { ObjectType } from "../../../types/ObjectType";
import { renderArrow } from "../objects/renderArrow";
import { renderCircle } from "../objects/renderCircle";
import { renderEquation } from "../objects/renderEquation";
import { renderGroup } from "../objects/renderGroup";
import { renderImage } from "../objects/renderImage";
import { renderLine } from "../objects/renderLine";
import { renderMask } from "../objects/renderMask";
import { renderPath } from "../objects/renderPath";
import { renderPolygon } from "../objects/renderPolygon";
import { renderRectangle } from "../objects/renderRectangle";
import { renderSpotlight } from "../objects/renderSpotlight";
import { renderSvg } from "../objects/renderSvg";
import { renderText } from "../objects/renderText";
import { renderThreeScene } from "../objects/renderThreeScene";
import { BrowserCanvasObjectRenderer } from "../types/BrowserCanvasObjectRenderer";

type ObjectRendererMap = Record<
  ObjectType | typeof ThreeObjectType.SCENE,
  BrowserCanvasObjectRenderer<any>
>;

export const DEFAULT_OBJECT_RENDERERS: ObjectRendererMap = {
  [ObjectType.ARROW]: renderArrow,
  [ObjectType.CIRCLE]: renderCircle,
  [ObjectType.EQUATION]: renderEquation,
  [ObjectType.GROUP]: renderGroup,
  [ObjectType.IMAGE]: renderImage,
  [ObjectType.LINE]: renderLine,
  [ObjectType.MASK]: renderMask,
  [ObjectType.PATH]: renderPath,
  [ObjectType.POLYGON]: renderPolygon,
  [ObjectType.RECTANGLE]: renderRectangle,
  [ObjectType.SLIDE_OBJECT]: () => {},
  [ObjectType.SPOTLIGHT]: renderSpotlight,
  [ObjectType.SVG]: renderSvg,
  [ObjectType.TEXT]: renderText,
  [ThreeObjectType.SCENE]: renderThreeScene,
};
