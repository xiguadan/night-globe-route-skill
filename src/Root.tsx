import React from "react";
import { Composition } from "remotion";
import {
  NightGlobe,
  nightGlobeSchema,
  defaultNightGlobeProps,
  calculateNightGlobeMetadata,
} from "./NightGlobe";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="NightGlobe"
      component={NightGlobe}
      fps={30}
      width={1080}
      height={1920}
      schema={nightGlobeSchema}
      defaultProps={defaultNightGlobeProps}
      calculateMetadata={calculateNightGlobeMetadata}
    />
  );
};
