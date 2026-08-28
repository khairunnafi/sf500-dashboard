import{c as E,S as e}from"./index-B4c5zMmd.js";import{r as o}from"./vendor-react-C28R9u2Y.js";/**
 * @license lucide-react v0.462.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const i=E("Calendar",[["path",{d:"M8 2v4",key:"1cmpym"}],["path",{d:"M16 2v4",key:"4m81vk"}],["rect",{width:"18",height:"18",x:"3",y:"4",rx:"2",key:"1hopcy"}],["path",{d:"M3 10h18",key:"8toen8"}]]);function v(){const[c,t]=o.useState(()=>localStorage.getItem(e.SELECTED_DEVICE_NAME));return o.useEffect(()=>{const a=n=>{n.key===e.SELECTED_DEVICE_NAME&&t(n.newValue)},r=()=>{t(localStorage.getItem(e.SELECTED_DEVICE_NAME))};return window.addEventListener("storage",a),window.addEventListener("device-selected",r),()=>{window.removeEventListener("storage",a),window.removeEventListener("device-selected",r)}},[]),c}export{i as C,v as u};
