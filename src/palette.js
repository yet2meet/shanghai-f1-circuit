// 全项目 8 条赛道共用的建筑导视低饱和看台色板（方向 A）
import * as THREE from 'three';

export const TIER = {
  premier: '#b84a48', // 主直道 / 旗舰最高票档（克制赛红）
  gold: '#c49a45',    // 高价位 / 经典重刹与核心弯角（暖金琥珀）
  blue: '#4b79a8',    // 中高价位 / 标准结构看台（经典钢蓝）
  teal: '#47876f',    // 外围弯角 / 进阶票档（松石青绿）
  grass: '#68945e',   // 草坡 / 自由观赛区 GA（自然草绿）
  vip: '#556272',     // 围场俱乐部 / 款待包厢（深岩灰蓝）
};

/** 同一看台内部分区在同一色相下做微明度梯度调节 */
export function tint(hex, deltaL = 0) {
  return `#${new THREE.Color(hex).offsetHSL(0, 0, deltaL).getHexString()}`;
}
