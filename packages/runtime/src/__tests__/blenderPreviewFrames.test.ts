import {expect,it} from 'vitest';
import {representativePreviewFrames} from '../videoStudio/blenderProduction';
it('selects bounded actual integer first/middle/last positions and de-duplicates a one-frame range',()=>{expect(representativePreviewFrames({durationSeconds:1})).toEqual([1,13,24]);expect(representativePreviewFrames({durationSeconds:4})).toEqual([1,49,96]);expect(representativePreviewFrames({durationSeconds:8})).toEqual([1,97,192]);expect(representativePreviewFrames({durationSeconds:0})).toEqual([1])});
