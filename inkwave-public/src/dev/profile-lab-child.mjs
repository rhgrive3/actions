import {runArm} from './profile-lab-run.mjs';
import {seedOfflineProfilePresentation} from '../../patches/splatoon3/runtime/clock.mjs';
if(window.parent!==window&&new URLSearchParams(location.search).get('offlineProfileLab')==='1')window.__iwRunOfflineLab=(p,t,onPhase,signal)=>runArm(p,t,onPhase,seedOfflineProfilePresentation,signal);
