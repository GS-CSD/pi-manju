import {inspectRole,type Assignment} from './reviewRules';

self.onmessage=(event:MessageEvent<Assignment>)=>{
  self.postMessage(inspectRole(event.data));
};
