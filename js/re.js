// TOUTATOUR — niveau 9 « Île de Ré » : le monde. Silhouette réelle (trait de côte OpenStreetMap, © contributeurs
// OSM, ODbL) simplifiée (Douglas-Peucker 22 m) et mise à l'échelle 1/30, terrain, villages blancs aux volets verts,
// pont, phares, Saint-Martin (port, citadelle, remparts de Vauban), clocher d'Ars, marais salants, parcs à huîtres,
// bouchots, pins, banc de sable de Trousse-Chemise ; houle de tempête (TT.Water.setStorm) et météo par zone (ciel,
// brouillard, lumières, couleur de la mer, pluie, éclairs, tonnerre, vent, musique).
// Repère : origine = départ au large de La Flotte, x = est, −z = nord (le nord est en haut de la minimap).
// API :
//   TT.Re.prepare(def)                → remplit def (tracé, portes, tremplins, rangées…) avant TT.Course.build
//   const W = TT.Re.build(scene, root, { quality, course })   (après buildTrack / buildWorld)
//   W.contact(ski, out) / W.landContact(x, z, margin, out)    berges solides (TT.Physics.setBanks)
//   W.landD(x, z) (distance signée, > 0 sur terre) · W.groundAt(x, z) (hauteur du sol)
//   W.obstacles [{ x, z, r }] (piles du pont, phares en mer) · W.lands (polygones minimap)
//   W.foot : monde marchable pour TT.OnFoot (heightAt, waterAt, isLand, normalAt, solids = bâtiments)
//   W.weatherAt(s) (0 soleil … 1 tempête) · W.update(dt, t, camera, racers) · W.postCamera(dt, t, camera, racers)
//   W.dispose()
(function () {
  'use strict';
  const TT = window.TT;
  if (!TT || !window.THREE) return;
  const V3 = THREE.Vector3;
  const PI = Math.PI, TAU = PI * 2;
  const clamp = TT.clamp, lerp = TT.lerp, sstep = TT.smoothstep;

  // ---------------------------------------------------------------------------
  // Données géographiques (générées hors ligne depuis OSM : natural=coastline, place=*, man_made=lighthouse,
  // pont « Pont de l'Île de Ré »). Unité : mètre de jeu. control = tracé (sens horaire depuis La Flotte).
  // ---------------------------------------------------------------------------
  const GEO = {"scale":0.028571,"origin":[46.1975,-1.3195],"control":[[0.0,0.0],[58.3,-7.9],[109.0,17.5],[139.8,58.7],[164.4,92.1],[166.2,122.2],[137.6,157.2],[80.4,182.6],[13.2,206.4],[-59.9,188.9],[-136.9,146.1],[-214.0,98.4],[-288.8,57.2],[-365.4,36.5],[-430.4,49.2],[-496.4,14.3],[-540.4,-55.6],[-564.7,-119.1],[-551.4,-173.0],[-485.4,-185.7],[-419.4,-223.8],[-344.5,-217.5],[-315.9,-173.0],[-300.5,-138.1],[-276.3,-123.8],[-205.8,-131.8],[-164.0,-96.8],[-128.8,-63.5],[-93.6,-50.8],[-62.7,-42.9]],"bridge":[[139.8,106.5],[148.0,99.3],[156.1,93.1],[165.4,87.2],[174.4,82.3],[183.7,78.1],[194.0,74.3],[203.8,71.6],[214.0,69.4]],"places":{"Saint-Martin-de-Ré":[-107.2,-13.3],"La Flotte":[-12.4,28.2],"Rivedoux-Plage":[98.3,129.1],"Sainte-Marie-de-Ré":[17.5,153.5],"Les Grenettes":[-83.6,116.2],"La Noue":[-28.2,133.8],"Le Bois-Plage-en-Ré":[-161.7,35.3],"La Couarde-sur-Mer":[-231.4,10.8],"Le Martray":[-369.3,-12.6],"Ars-en-Ré":[-432.2,-33.5],"Saint-Clément-des-Baleines":[-491.3,-99.6],"Les Portes-en-Ré":[-391.2,-169.3],"Trousse Chemise":[-355.7,-109.9],"Loix":[-257.5,-84.2],"Pointe du Grouin":[-201.4,-101.4],"Pointe de Sablanceaux":[145.6,102.7],"Phare des Baleines":[-531.9,-148.3],"Vieux Phare des Baleines":[-533.8,-149.6],"Phare de Chanchardon":[-339.1,113.0],"Phare des Baleineaux":[-588.2,-210.2],"Phare de Chauveau":[101.1,202.2],"Plage de Trousse Chemise":[-343.8,-120.0],"Plage de la Loge":[-356.7,-153.5],"Plage de la Redoute":[-364.1,-162.6],"Pointe du Lizay":[-401.2,-202.3],"Plage du Lizay":[-430.4,-187.8],"Plage des Grenettes":[-96.8,113.9],"Plage de Gros Jonc":[-118.3,95.3],"Plage du Petit Sergent":[-139.0,79.0],"Plage des Gollandières":[-184.2,54.4],"Plage du Peu des Hommes":[-240.6,26.3],"Plage du Martray":[-378.4,-0.8],"Plage de la Grange":[-462.4,-12.6],"Plage de la Pointe de Grignon":[-475.8,-22.1],"Plage de la Conche des Baleines":[-486.3,-155.3],"Plage du Petit Bec":[-448.6,-174.3],"Plage de Montamer":[-34.0,150.3],"Plage de la Basse Benaie":[11.2,168.6],"Plage de Port Notre-Dame":[52.3,168.5],"Plage sud de Rivedoux-plage":[122.6,126.5],"Plage nord de Rivedoux-plage":[121.7,110.3],"Plage de l'Arnerault":[3.0,32.1],"La Cible":[-77.0,-23.2],"Plage du Grouin":[-207.2,-94.1],"Plage de la Tonille":[-217.0,-87.2],"Pointe de Chef de Baie":[248.4,163.3],"Pointe de l'Aiguillon":[265.9,-223.3],"Feu du Fier":[-355.7,-123.4],"Le Gillieux":[-512.6,-130.4],"La Patache":[-358.8,-108.4],"Plage du Boutillon":[-339.6,-15.7],"Plage des Prises":[-291.7,-3.0],"Plage du Peu Ragot":[-258.3,16.5],"Plage de Radia":[-486.7,-51.8],"Plage de la Saucière":[-412.1,-190.2],"Plage du Grand Marchais":[-388.4,-187.0]},"polys":{"re":[[-99.6,-33.0],[-99.5,-31.8],[-101.6,-31.5],[-102.5,-30.2],[-103.8,-24.3],[-105.4,-23.7],[-105.7,-24.6],[-104.6,-26.0],[-104.7,-27.9],[-106.9,-27.8],[-108.6,-24.7],[-106.3,-24.4],[-106.0,-23.4],[-107.1,-23.0],[-110.1,-24.3],[-106.9,-30.1],[-106.1,-29.7],[-106.4,-28.5],[-104.7,-28.5],[-103.0,-30.6],[-104.5,-31.4],[-101.0,-33.9],[-104.0,-31.6],[-107.2,-31.6],[-109.3,-27.7],[-116.8,-26.0],[-126.4,-26.0],[-135.2,-23.3],[-164.5,-18.3],[-171.7,-19.1],[-180.6,-17.6],[-196.5,-18.6],[-206.4,-22.3],[-215.9,-21.8],[-233.0,-23.7],[-236.2,-25.8],[-236.4,-28.1],[-237.1,-27.5],[-240.8,-28.4],[-240.2,-23.9],[-238.9,-22.0],[-238.8,-19.8],[-239.8,-19.3],[-242.8,-23.4],[-241.7,-24.0],[-239.3,-20.7],[-242.8,-27.6],[-245.5,-29.6],[-248.8,-27.2],[-246.5,-31.1],[-248.4,-33.1],[-247.3,-34.4],[-247.2,-36.6],[-254.0,-41.0],[-256.5,-39.4],[-258.4,-40.4],[-258.6,-37.6],[-260.3,-39.2],[-263.8,-40.2],[-264.2,-42.9],[-259.3,-49.2],[-261.9,-50.7],[-266.8,-49.2],[-267.3,-52.9],[-263.1,-53.8],[-264.2,-58.1],[-262.1,-58.2],[-262.4,-59.2],[-260.2,-62.3],[-252.3,-58.9],[-247.5,-61.5],[-227.6,-65.3],[-219.6,-68.2],[-216.9,-71.0],[-214.7,-76.8],[-218.0,-84.0],[-217.0,-91.4],[-214.5,-90.3],[-212.0,-93.9],[-209.7,-95.2],[-206.9,-94.6],[-203.7,-92.2],[-201.7,-92.7],[-200.6,-95.5],[-201.0,-101.8],[-209.4,-105.0],[-212.2,-105.1],[-235.0,-104.0],[-247.5,-101.5],[-261.0,-100.3],[-276.0,-100.4],[-287.1,-97.9],[-308.1,-97.9],[-315.4,-98.7],[-321.7,-100.9],[-326.1,-96.7],[-331.4,-94.8],[-329.4,-94.4],[-327.9,-92.6],[-327.2,-87.3],[-324.7,-87.9],[-327.1,-88.5],[-327.4,-92.7],[-328.7,-95.0],[-325.5,-95.7],[-322.2,-99.9],[-313.1,-97.0],[-307.1,-97.2],[-307.5,-93.7],[-304.3,-93.0],[-304.4,-91.6],[-301.0,-89.0],[-303.0,-84.6],[-302.6,-82.7],[-304.1,-83.6],[-304.3,-81.8],[-305.5,-81.1],[-308.5,-83.3],[-317.3,-82.1],[-318.1,-81.1],[-321.5,-81.7],[-322.7,-71.3],[-320.8,-69.3],[-323.1,-67.8],[-323.3,-65.5],[-326.6,-63.6],[-324.2,-64.4],[-324.6,-60.9],[-330.8,-59.8],[-330.4,-57.4],[-331.8,-57.0],[-332.9,-55.2],[-337.1,-54.8],[-339.4,-52.5],[-344.8,-53.0],[-349.2,-55.5],[-351.7,-55.3],[-352.1,-52.4],[-354.1,-51.5],[-355.8,-48.3],[-359.5,-47.8],[-356.2,-40.5],[-354.4,-40.4],[-351.2,-42.8],[-349.6,-40.7],[-343.1,-39.5],[-349.3,-40.1],[-351.1,-42.1],[-354.4,-39.5],[-347.0,-31.5],[-354.7,-39.1],[-356.2,-38.9],[-354.6,-38.4],[-356.8,-37.0],[-359.6,-39.0],[-365.0,-33.0],[-365.7,-34.0],[-363.6,-38.2],[-363.3,-41.1],[-365.9,-33.9],[-364.7,-30.9],[-365.8,-28.0],[-364.7,-22.1],[-363.3,-20.6],[-361.3,-21.2],[-360.8,-17.8],[-359.2,-16.9],[-360.5,-16.3],[-360.9,-17.1],[-361.3,-15.1],[-366.9,-14.9],[-367.8,-18.0],[-370.4,-19.6],[-370.1,-28.8],[-372.3,-32.1],[-374.4,-32.9],[-378.5,-32.6],[-380.1,-30.4],[-382.9,-30.5],[-386.9,-35.4],[-387.8,-35.2],[-383.1,-30.5],[-383.2,-28.3],[-381.8,-27.7],[-379.9,-24.8],[-385.5,-23.5],[-384.7,-21.3],[-390.7,-18.6],[-392.1,-19.9],[-391.2,-20.7],[-389.0,-21.0],[-385.3,-24.9],[-382.6,-25.4],[-384.8,-28.4],[-384.5,-30.4],[-386.7,-30.6],[-388.7,-33.6],[-393.4,-29.7],[-395.7,-30.0],[-396.4,-31.3],[-393.8,-30.8],[-393.7,-32.6],[-391.1,-33.9],[-391.5,-35.5],[-394.3,-38.3],[-398.4,-35.1],[-399.3,-36.3],[-399.0,-38.5],[-401.9,-42.0],[-401.3,-42.9],[-399.5,-42.9],[-399.5,-39.7],[-397.4,-38.3],[-394.3,-40.1],[-387.9,-35.3],[-389.0,-37.2],[-383.8,-42.1],[-386.1,-46.6],[-383.0,-47.5],[-383.2,-49.0],[-389.4,-54.4],[-388.5,-55.5],[-389.5,-57.1],[-397.7,-60.7],[-402.1,-57.0],[-409.4,-55.1],[-420.0,-47.3],[-423.4,-41.2],[-421.3,-41.9],[-422.0,-37.6],[-424.2,-40.6],[-422.0,-47.0],[-412.0,-54.3],[-412.8,-56.2],[-416.1,-53.2],[-418.6,-55.1],[-416.5,-58.4],[-412.8,-56.4],[-413.3,-57.7],[-416.5,-58.6],[-420.6,-53.1],[-421.4,-53.4],[-418.7,-58.5],[-416.1,-60.0],[-410.1,-57.8],[-411.6,-66.2],[-414.1,-67.1],[-416.0,-66.3],[-417.9,-67.5],[-423.4,-73.6],[-422.2,-74.8],[-426.3,-79.7],[-430.4,-78.0],[-430.6,-76.9],[-432.1,-76.9],[-434.4,-73.9],[-433.7,-78.2],[-435.7,-79.4],[-432.8,-79.4],[-425.5,-81.7],[-430.1,-94.2],[-429.7,-96.2],[-428.0,-95.8],[-427.9,-96.6],[-430.5,-104.2],[-432.7,-106.0],[-429.9,-106.4],[-430.6,-119.0],[-429.4,-119.2],[-427.4,-109.5],[-424.9,-109.7],[-423.0,-104.1],[-422.0,-103.0],[-421.1,-103.6],[-418.5,-96.4],[-415.9,-92.7],[-411.1,-92.3],[-407.1,-95.8],[-406.8,-100.0],[-398.2,-108.3],[-397.8,-109.9],[-401.2,-116.2],[-399.3,-117.7],[-397.2,-118.0],[-397.5,-119.7],[-395.7,-120.5],[-392.2,-118.7],[-386.2,-119.0],[-386.1,-111.2],[-382.7,-108.6],[-380.6,-102.2],[-371.6,-98.7],[-363.2,-97.7],[-355.5,-99.0],[-354.0,-103.2],[-350.5,-104.4],[-340.3,-111.9],[-340.1,-113.2],[-344.0,-120.2],[-344.4,-123.6],[-354.2,-131.9],[-357.2,-136.2],[-357.0,-152.1],[-357.9,-158.3],[-359.5,-160.3],[-364.7,-161.7],[-369.8,-165.2],[-371.5,-168.1],[-373.2,-177.4],[-382.0,-181.0],[-384.6,-186.3],[-398.4,-192.1],[-408.6,-188.9],[-423.5,-192.0],[-427.6,-190.9],[-437.0,-184.5],[-445.5,-173.9],[-459.0,-162.0],[-475.2,-151.9],[-490.0,-144.5],[-493.9,-145.3],[-497.0,-144.1],[-497.4,-145.0],[-500.1,-144.4],[-507.8,-145.3],[-526.8,-150.7],[-531.5,-151.1],[-535.1,-150.2],[-534.5,-138.0],[-531.3,-125.3],[-523.3,-112.1],[-516.6,-106.1],[-507.0,-94.1],[-495.8,-74.3],[-493.8,-72.8],[-489.7,-64.1],[-488.1,-51.7],[-482.4,-41.6],[-476.6,-25.8],[-474.3,-15.4],[-464.3,-15.3],[-450.4,-10.0],[-449.4,-11.3],[-448.0,-11.1],[-433.7,-5.7],[-420.6,2.2],[-409.0,13.5],[-407.5,12.3],[-399.2,10.9],[-395.0,8.9],[-394.4,7.7],[-387.0,4.6],[-377.0,-5.6],[-373.6,-7.9],[-359.2,-11.7],[-359.1,-12.6],[-355.8,-13.9],[-348.8,-14.8],[-348.0,-15.8],[-339.2,-17.7],[-328.7,-18.1],[-327.9,-19.0],[-313.8,-15.8],[-272.6,5.3],[-255.8,15.5],[-245.1,23.9],[-225.3,29.4],[-183.2,53.9],[-154.2,67.6],[-145.1,73.8],[-128.6,87.3],[-112.5,95.9],[-93.4,115.9],[-73.5,133.7],[-66.3,135.8],[-52.3,144.3],[-46.3,146.8],[-38.3,146.3],[-34.0,148.5],[-25.7,150.6],[-17.8,157.6],[-13.1,160.4],[-9.5,164.5],[-3.8,165.8],[4.0,165.7],[11.5,170.5],[16.1,170.6],[21.7,172.3],[32.1,172.8],[40.5,168.5],[47.3,168.8],[52.5,167.1],[57.5,167.5],[59.1,166.5],[66.4,167.6],[68.1,166.8],[69.6,164.4],[72.2,163.7],[79.1,165.6],[86.5,169.2],[89.4,168.9],[91.5,166.1],[97.4,151.7],[106.1,141.1],[115.7,131.4],[134.4,117.8],[142.7,113.4],[143.8,111.0],[147.0,110.9],[146.8,109.6],[143.8,110.6],[142.5,104.5],[140.6,103.3],[125.8,114.0],[118.0,117.4],[106.8,119.4],[100.8,119.2],[98.2,118.0],[94.2,114.9],[91.9,111.7],[92.5,110.7],[91.5,111.4],[90.6,110.4],[93.0,109.6],[89.1,109.3],[83.4,103.3],[83.1,99.8],[80.2,93.1],[82.7,84.1],[76.9,77.2],[76.4,74.2],[72.3,70.7],[71.1,66.6],[66.5,61.7],[69.2,55.7],[67.8,55.4],[68.2,54.8],[70.5,56.1],[70.3,54.4],[71.3,54.1],[70.2,51.4],[64.3,45.4],[63.1,37.5],[58.2,31.8],[50.7,28.5],[42.8,26.8],[29.7,22.0],[25.9,21.7],[5.8,33.3],[2.1,34.0],[-3.6,32.9],[-8.1,29.3],[-9.5,32.5],[-10.5,32.0],[-9.4,28.9],[-8.0,28.9],[-9.3,28.6],[-9.0,28.0],[-7.5,27.1],[-5.2,27.5],[-7.7,27.0],[-9.9,28.6],[-18.3,23.2],[-31.3,11.2],[-39.9,-0.7],[-47.4,-7.4],[-53.8,-9.4],[-58.6,-13.8],[-66.8,-18.8],[-75.4,-21.4],[-77.5,-24.8],[-77.1,-27.0],[-84.7,-26.9],[-85.7,-29.0],[-85.5,-26.8],[-86.6,-26.9],[-86.0,-29.6],[-87.7,-27.2],[-97.0,-28.3]],"main":[[-48.9,-435.7],[-16.4,-406.3],[3.0,-373.3],[16.0,-337.7],[25.1,-328.3],[36.9,-307.8],[46.5,-298.6],[70.4,-284.6],[77.0,-285.0],[100.8,-276.8],[113.6,-264.4],[122.4,-260.1],[126.0,-259.5],[130.3,-262.8],[120.2,-285.1],[117.3,-282.8],[119.7,-281.8],[117.0,-280.7],[118.5,-278.6],[108.0,-288.4],[107.3,-292.0],[108.4,-286.4],[104.4,-282.6],[98.5,-282.0],[94.8,-286.3],[94.7,-289.8],[106.4,-302.0],[100.1,-301.0],[97.6,-297.1],[79.4,-293.5],[89.9,-301.0],[89.3,-303.8],[83.3,-306.5],[84.0,-326.2],[73.9,-329.1],[65.7,-339.9],[53.8,-342.7],[50.0,-347.7],[48.9,-345.0],[49.2,-354.4],[45.9,-355.2],[47.8,-355.8],[41.5,-382.4],[28.7,-398.2],[26.5,-397.1],[28.1,-399.0],[12.8,-428.2],[1.8,-439.6],[-18.9,-446.3],[-17.2,-449.0],[-4.2,-444.8],[18.6,-429.0],[33.5,-399.1],[40.1,-393.5],[39.5,-401.2],[55.6,-361.5],[62.7,-362.0],[61.2,-367.0],[66.9,-359.7],[71.8,-361.9],[77.7,-360.3],[94.4,-350.8],[97.7,-344.4],[115.4,-329.0],[159.2,-295.0],[189.0,-263.5],[195.7,-252.7],[199.2,-255.3],[218.7,-240.1],[228.7,-238.4],[246.2,-220.1],[251.7,-219.2],[257.4,-223.6],[266.6,-224.0],[258.3,-226.3],[251.6,-234.2],[244.6,-256.0],[248.4,-287.8],[275.1,-326.6],[277.8,-326.3],[285.9,-337.3],[295.0,-341.2],[295.8,-343.6],[289.3,-342.5],[286.9,-346.2],[307.4,-352.7],[310.0,-357.1],[307.6,-358.0],[310.8,-358.7],[310.9,-362.0],[314.9,-358.2],[324.7,-358.0],[334.5,-361.4],[334.6,-363.5],[350.1,-365.1],[357.4,-361.7],[363.1,-364.0],[363.1,-361.6],[372.0,-359.3],[373.5,-356.4],[383.3,-356.2],[391.3,-348.3],[409.7,-344.0],[415.5,-339.2],[411.3,-333.9],[411.6,-320.9],[415.4,-299.3],[421.6,-286.9],[420.2,-279.6],[423.7,-274.6],[421.6,-271.4],[425.1,-264.0],[427.1,-245.2],[429.8,-236.2],[432.6,-235.3],[432.5,-212.5],[433.6,-209.2],[441.2,-209.3],[435.9,-208.0],[437.6,-205.6],[431.5,-207.7],[421.2,-200.6],[414.0,-187.7],[407.8,-184.6],[406.9,-181.4],[397.6,-179.7],[392.9,-181.6],[397.2,-179.5],[393.3,-175.1],[386.4,-142.8],[373.2,-127.0],[354.4,-121.5],[347.1,-105.2],[331.5,-93.1],[323.0,-80.0],[315.9,-76.8],[299.8,-75.5],[287.8,-60.3],[278.6,-57.1],[262.4,-45.5],[248.7,-18.7],[254.3,-12.3],[262.9,-15.2],[262.8,-12.4],[255.9,-12.5],[263.8,-7.1],[264.8,10.5],[248.1,41.8],[228.3,47.7],[222.9,56.2],[220.4,67.2],[212.9,68.8],[219.3,71.2],[219.1,75.3],[213.1,78.0],[206.4,91.0],[195.5,99.5],[191.9,112.3],[191.7,126.1],[195.5,126.9],[211.5,115.2],[218.0,124.5],[215.2,125.3],[217.8,126.2],[215.1,129.4],[206.3,126.1],[211.4,134.8],[196.5,146.3],[189.0,135.6],[193.0,144.9],[199.0,150.8],[203.5,150.2],[205.5,154.6],[204.3,150.2],[210.4,147.7],[211.8,151.4],[209.2,153.2],[212.3,151.6],[211.0,154.1],[216.7,153.7],[216.8,158.5],[203.1,156.1],[204.3,158.3],[227.7,157.8],[233.4,160.0],[239.2,156.4],[248.4,163.4],[266.0,158.4],[291.0,145.8],[295.0,149.3],[289.5,142.7],[292.1,139.1],[321.6,141.6],[327.7,137.2],[344.1,132.7],[351.4,136.9],[354.2,133.8],[356.5,137.1],[363.3,133.9],[367.2,125.3],[371.0,125.5],[368.5,130.3],[373.0,128.6],[373.4,131.6],[367.9,131.0],[365.0,135.5],[373.5,135.5],[373.6,137.7],[370.5,137.7],[369.1,151.5],[368.1,136.8],[360.5,137.7],[351.6,143.6],[349.1,154.5],[334.8,159.1],[348.3,157.4],[343.2,176.0],[337.7,178.5],[336.7,175.3],[339.9,168.8],[337.2,166.4],[333.7,169.1],[335.1,174.4],[328.3,176.4],[324.0,162.2],[330.2,157.3],[326.0,159.2],[322.6,164.5],[324.9,176.5],[320.7,178.4],[325.3,176.6],[326.0,181.7],[319.8,187.2],[337.5,187.5],[347.8,191.7],[363.1,190.6],[375.5,205.0],[375.8,214.5],[381.8,222.5],[391.8,225.2],[400.3,222.7],[406.9,226.1],[417.0,223.8],[422.0,225.6],[430.0,252.1],[427.6,274.2],[413.7,281.1],[394.0,277.7],[593.3,-436.6],[593.3,277.8]],"aix":[[313.5,601.8],[318.4,601.6],[320.2,604.5],[318.4,601.1],[320.6,597.5],[317.8,595.6],[323.1,591.4],[325.5,586.3],[327.8,585.5],[329.0,583.0],[329.1,579.6],[326.7,581.1],[326.2,579.0],[325.1,580.8],[326.0,578.2],[324.7,578.3],[325.4,576.7],[323.9,576.1],[324.7,575.4],[323.3,572.5],[323.7,570.2],[327.3,566.6],[332.6,564.3],[336.9,564.1],[342.2,568.5],[361.7,568.7],[363.4,567.9],[363.0,565.2],[357.2,559.4],[355.8,555.9],[351.9,556.4],[351.7,554.9],[349.7,554.8],[349.8,553.0],[347.2,552.1],[345.6,549.8],[343.1,550.4],[335.9,547.6],[333.2,545.1],[331.0,548.3],[325.5,551.0],[318.8,550.2],[314.1,559.2],[314.7,569.9],[312.3,577.1],[311.7,584.8],[308.8,588.4],[312.9,591.6],[312.8,594.1],[310.5,594.7],[309.9,596.8]],"oleron":[[157.0,658.1],[132.8,658.3],[88.1,666.7],[69.7,667.5],[19.3,652.0],[-2.1,635.8],[-2.6,622.7],[0.1,622.6],[-3.6,621.9],[-0.0,621.5],[-2.5,620.2],[-1.3,618.7],[-17.8,610.2],[-18.1,604.2],[-34.2,591.5],[-35.2,583.1],[-57.5,576.9],[-57.1,574.2],[-75.7,562.1],[-75.0,550.2],[-90.2,546.7],[-109.0,532.9],[-114.3,523.0],[-113.6,516.9],[-110.1,515.0],[-116.0,510.2],[-113.8,506.9],[-109.5,507.3],[-105.4,516.7],[-104.4,513.2],[-107.5,508.2],[-105.0,506.0],[-110.4,504.0],[-111.6,500.9],[-157.8,492.8],[-167.0,486.0],[-187.0,479.3],[-192.8,473.9],[-201.0,474.2],[-206.0,478.9],[-202.0,483.9],[-201.0,496.7],[-177.1,576.0],[-165.9,593.6],[-152.2,628.4],[-150.8,637.8],[263.1,658.8],[-287.3,658.8]]}};
  const LAT0 = 46.2, LON0 = -1.4, KX = 77049.378, KZ = 111132;
  const OX = (GEO.origin[1] - LON0) * KX, OZ = -(GEO.origin[0] - LAT0) * KZ;
  // latitude / longitude réelles → coordonnées de jeu
  function ll(lat, lon) {
    return [((lon - LON0) * KX - OX) * GEO.scale, (-(lat - LAT0) * KZ - OZ) * GEO.scale];
  }
  const PL = GEO.places;
  const K = GEO.scale / 0.0333; // réglages géographiques écrits pour l'échelle 1/30

  const Re = (TT.Re = { GEO, ll });
  const FINISH_TAIL = 80; // = course.js (centerline prolongée après l'arrivée)

  // ---------------------------------------------------------------------------
  // Outils
  // ---------------------------------------------------------------------------
  function hash2(ix, iz, s) {
    let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul((s | 0) + 1, 1274126177)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function vnoise(x, z, s) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
    const a = hash2(ix, iz, s), b = hash2(ix + 1, iz, s), c = hash2(ix, iz + 1, s), d = hash2(ix + 1, iz + 1, s);
    return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
  }
  const _col = new THREE.Color();
  const CK = 0.66; // couleurs auteurisées « perçues » puis atténuées (les lumières du jeu donnent ≈ ×1.6–1.9)
  function rgb(hex, k) {
    k = (k == null ? 1 : k) * CK;
    return [((hex >> 16) & 255) / 255 * k, ((hex >> 8) & 255) / 255 * k, (hex & 255) / 255 * k];
  }
  function mixc(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

  let VC_MAT = null, INK_MAT = null, INK_THIN = null;
  function vcMat() {
    if (!VC_MAT) VC_MAT = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: TT.toonGradient() });
    return VC_MAT;
  }
  // contour encré par extrusion le long des normales (marche pour les formes allongées, contrairement au contour
  // à l'échelle uniforme) ; th en mètres
  function inkMat(th) {
    const m = new THREE.MeshBasicMaterial({ color: TT.PALETTE.ink, side: THREE.BackSide });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed += normalize(normal) * ' + th.toFixed(3) + ';');
    };
    m.customProgramCacheKey = () => 'reInk' + th.toFixed(3);
    m.userData.noUnderwater = true;
    return m;
  }
  function ink() { return INK_MAT || (INK_MAT = inkMat(0.09)); }
  function inkThin() { return INK_THIN || (INK_THIN = inkMat(0.04)); }

  // Fusion de pièces colorées : [{ g: BufferGeometry, c: [r,g,b] | hex, m: Matrix4 }] → BufferGeometry indexée
  const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s3 = new V3(), _p3 = new V3();
  function M(x, y, z, rx, ry, rz, sx, sy, sz) {
    _e.set(rx || 0, ry || 0, rz || 0, 'YXZ');
    _q.setFromEuler(_e);
    _s3.set(sx == null ? 1 : sx, sy == null ? (sx == null ? 1 : sx) : sy, sz == null ? (sx == null ? 1 : sx) : sz);
    _p3.set(x || 0, y || 0, z || 0);
    return new THREE.Matrix4().compose(_p3, _q, _s3);
  }
  function merge(parts) {
    let nv = 0, ni = 0;
    const gs = [];
    for (const p of parts) {
      const gg = p.g.clone();
      if (p.m) gg.applyMatrix4(p.m);
      if (!gg.attributes.normal) gg.computeVertexNormals();
      gs.push([gg, typeof p.c === 'number' ? rgb(p.c) : p.c]);
      nv += gg.attributes.position.count;
      ni += gg.index ? gg.index.count : gg.attributes.position.count;
    }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let ov = 0, oi = 0;
    for (const [g, c] of gs) {
      const P = g.attributes.position.array, N = g.attributes.normal.array, n = g.attributes.position.count;
      pos.set(P, ov * 3);
      nor.set(N, ov * 3);
      for (let i = 0; i < n; i++) { col[(ov + i) * 3] = c[0]; col[(ov + i) * 3 + 1] = c[1]; col[(ov + i) * 3 + 2] = c[2]; }
      if (g.index) { const I = g.index.array; for (let i = 0; i < I.length; i++) idx[oi + i] = I[i] + ov; oi += I.length; }
      else { for (let i = 0; i < n; i++) idx[oi + i] = ov + i; oi += n; }
      ov += n;
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    out.computeBoundingSphere();
    return out;
  }
  const BOX = () => new THREE.BoxGeometry(1, 1, 1);
  const CYL = (rt, rb, h, n) => new THREE.CylinderGeometry(rt, rb, h, n || 8);
  const CONE = (r, h, n) => new THREE.ConeGeometry(r, h, n || 8);
  // toit à deux pans (prisme), largeur w (x), profondeur d (z), hauteur h ; base à y = 0
  function roofGeo(w, d, h) {
    const g = new THREE.BufferGeometry();
    const x = w / 2, z = d / 2;
    const v = [
      -x, 0, -z, x, 0, -z, 0, h, -z, // pignon arrière
      x, 0, z, -x, 0, z, 0, h, z, // pignon avant
      -x, 0, -z, 0, h, -z, 0, h, z, -x, 0, -z, 0, h, z, -x, 0, z, // pan gauche
      x, 0, -z, x, 0, z, 0, h, z, x, 0, -z, 0, h, z, 0, h, -z, // pan droit
      -x, 0, -z, -x, 0, z, x, 0, z, -x, 0, -z, x, 0, z, x, 0, -z, // dessous
    ];
    // triangles écrits dans le sens horaire : on les retourne (faces vers l'extérieur)
    for (let i = 0; i < v.length; i += 9) {
      for (let k = 0; k < 3; k++) { const t = v[i + 3 + k]; v[i + 3 + k] = v[i + 6 + k]; v[i + 6 + k] = t; }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    const idx = [];
    for (let i = 0; i < v.length / 3; i++) idx.push(i);
    g.setIndex(idx);
    return g;
  }

  // ---------------------------------------------------------------------------
  // prepare(def) : tracé + objets de course (appelé par course.js avant buildTrack)
  // ---------------------------------------------------------------------------
  function splineLength(ctrl) {
    const c = new THREE.CatmullRomCurve3(ctrl.map((p) => new V3(p[0], 0, p[1])), false, 'centripetal');
    const t = new V3();
    let L = 0, px = 0, pz = 0;
    for (let i = 0; i <= 2000; i++) {
      c.getPoint(i / 2000, t);
      if (i) L += Math.hypot(t.x - px, t.z - pz);
      px = t.x; pz = t.z;
    }
    return L;
  }
  const A = (name, dx, dz) => [PL[name][0] + (dx || 0), PL[name][1] + (dz || 0)];
  Re.prepare = function (def) {
    def.control = GEO.control.map((p) => [p[0], p[1]]);
    // échelle du tracé = 1 : course.js multiplie par (target + FINISH_TAIL) / longueur de la spline
    def.target = splineLength(def.control) - FINISH_TAIL;
    const C = GEO.control;
    // portes et tremplins seulement en zone calme (côté nord) ; rangées d'objets partout (ils flottent)
    def.gates = [
      { anchor: [(C[1][0] + C[2][0]) / 2, (C[1][1] + C[2][1]) / 2], off: 0.2 },
      { anchor: C[3], off: -0.2 },
      { anchor: A('Plage du Lizay'), off: 0.4 },
      { anchor: C[22], off: -0.3 },
      { anchor: A('Pointe du Grouin'), off: 0.3 },
    ];
    def.jumps = [
      { anchor: [C[0][0] + 50, C[0][1] - 6], amp: 1.8, pad: true },
      { anchor: C[2], amp: 2.0, pad: true },
      { anchor: [(C[19][0] + C[20][0]) / 2, (C[19][1] + C[20][1]) / 2], amp: 2.1, pad: true },
      { anchor: C[24], amp: 1.9, pad: true },
      { anchor: [(C[25][0] + C[26][0]) / 2, (C[25][1] + C[26][1]) / 2], amp: 2.2, pad: true },
    ];
    def.pads = [{ anchor: C[1], lat: -6 }, { anchor: C[21], lat: 6 }, { anchor: C[26], lat: -5 }];
    const RA = ['bonus', 'mushroom', 'missile', 'mushroom', 'bonus'];
    const RB = ['missile', 'bonus', 'mushroom', 'bonus', 'missile'];
    const RC = ['mushroom', 'missile', 'bonus', 'missile', 'mushroom'];
    def.rows = [
      { anchor: C[2], types: RB },
      { anchor: C[7], types: RA },
      { anchor: C[10], types: RC },
      { anchor: C[13], types: RB },
      { anchor: C[17], types: RA },
      { anchor: C[23], types: RC },
      { anchor: C[27], types: RA },
    ];
    def.offPickups = [
      { at: [C[11][0] - 10 * K, C[11][1] + 52 * K], type: 'bonus' }, // au large, dans la tempête
      { at: A('Phare des Baleineaux', 10, 14), type: 'bonus' },
      { at: [C[23][0] - 30, C[23][1] + 10], type: 'mushroom' }, // banc de sable
      { at: [C[4][0] + 26, C[4][1] - 4], type: 'bonus' }, // sous le pont, côté continent
    ];
  };

  // ---------------------------------------------------------------------------
  // Terre : champ de distance signée (> 0 sur terre) sur une grille, interpolation bilinéaire
  // ---------------------------------------------------------------------------
  const LD = { x0: -840, z0: -600, x1: 760, z1: 820, cell: 2.5, nx: 0, nz: 0, d: null, band: 60 };
  function polyEdges(polys) {
    let n = 0;
    for (const p of polys) n += p.length;
    const E = new Float64Array(n * 4);
    let k = 0;
    for (const p of polys) {
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[(i + 1) % p.length];
        E[k++] = a[0]; E[k++] = a[1]; E[k++] = b[0]; E[k++] = b[1];
      }
    }
    return E;
  }
  function buildSDF(polys) {
    const c = LD.cell;
    const nx = (LD.nx = Math.ceil((LD.x1 - LD.x0) / c) + 1);
    const nz = (LD.nz = Math.ceil((LD.z1 - LD.z0) / c) + 1);
    const E = polyEdges(polys), ne = E.length / 4;
    const inside = new Uint8Array(nx * nz);
    // remplissage pair-impair par lignes (union de polygones disjoints)
    const xs = [];
    for (let j = 0; j < nz; j++) {
      const z = LD.z0 + j * c;
      xs.length = 0;
      for (let e = 0; e < ne; e++) {
        const az = E[e * 4 + 1], bz = E[e * 4 + 3];
        if ((az <= z && bz > z) || (bz <= z && az > z)) {
          const t = (z - az) / (bz - az);
          xs.push(E[e * 4] + (E[e * 4 + 2] - E[e * 4]) * t);
        }
      }
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const i0 = Math.max(0, Math.ceil((xs[q] - LD.x0) / c)), i1 = Math.min(nx - 1, Math.floor((xs[q + 1] - LD.x0) / c));
        for (let i = i0; i <= i1; i++) inside[j * nx + i] = 1;
      }
    }
    // seaux grossiers d'arêtes
    const B = 25, bnx = Math.ceil((LD.x1 - LD.x0) / B) + 1, bnz = Math.ceil((LD.z1 - LD.z0) / B) + 1;
    const buckets = new Array(bnx * bnz);
    for (let e = 0; e < ne; e++) {
      const ax = E[e * 4], az = E[e * 4 + 1], bx = E[e * 4 + 2], bz = E[e * 4 + 3];
      const i0 = Math.floor((Math.min(ax, bx) - LD.x0) / B), i1 = Math.floor((Math.max(ax, bx) - LD.x0) / B);
      const j0 = Math.floor((Math.min(az, bz) - LD.z0) / B), j1 = Math.floor((Math.max(az, bz) - LD.z0) / B);
      for (let j = Math.max(0, j0); j <= Math.min(bnz - 1, j1); j++) {
        for (let i = Math.max(0, i0); i <= Math.min(bnx - 1, i1); i++) {
          const k = j * bnx + i;
          (buckets[k] || (buckets[k] = [])).push(e);
        }
      }
    }
    // voisinage ±3 seaux (≥ 60 m) : listes fusionnées
    const near = new Array(bnx * bnz);
    for (let j = 0; j < bnz; j++) {
      for (let i = 0; i < bnx; i++) {
        let l = null;
        for (let dj = -3; dj <= 3; dj++) {
          for (let di = -3; di <= 3; di++) {
            const ii = i + di, jj = j + dj;
            if (ii < 0 || jj < 0 || ii >= bnx || jj >= bnz) continue;
            const b = buckets[jj * bnx + ii];
            if (b) { if (!l) l = []; for (let q = 0; q < b.length; q++) l.push(b[q]); }
          }
        }
        if (l) near[j * bnx + i] = Int32Array.from(new Set(l));
      }
    }
    const d = (LD.d = new Float32Array(nx * nz));
    const band = LD.band;
    for (let j = 0; j < nz; j++) {
      const z = LD.z0 + j * c;
      const bj = Math.floor((z - LD.z0) / B);
      for (let i = 0; i < nx; i++) {
        const x = LD.x0 + i * c;
        const k = j * nx + i;
        const sg = inside[k] ? 1 : -1;
        const l = near[bj * bnx + Math.floor((x - LD.x0) / B)];
        if (!l) { d[k] = sg * band; continue; }
        let best = band * band;
        for (let q = 0; q < l.length; q++) {
          const e = l[q] * 4;
          const ax = E[e], az = E[e + 1], ex = E[e + 2] - ax, ez = E[e + 3] - az;
          const px = x - ax, pz = z - az;
          const ll2 = ex * ex + ez * ez;
          let t = ll2 > 1e-9 ? (px * ex + pz * ez) / ll2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dx = px - ex * t, dz = pz - ez * t;
          const d2 = dx * dx + dz * dz;
          if (d2 < best) best = d2;
        }
        d[k] = sg * Math.sqrt(best);
      }
    }
  }
  // opérations booléennes sur le champ : f(x, z) = distance signée de la forme (> 0 dedans)
  function sdfOp(cx, cz, R, f, mode) {
    const c = LD.cell, nx = LD.nx, d = LD.d;
    const i0 = Math.max(0, Math.floor((cx - R - LD.x0) / c)), i1 = Math.min(nx - 1, Math.ceil((cx + R - LD.x0) / c));
    const j0 = Math.max(0, Math.floor((cz - R - LD.z0) / c)), j1 = Math.min(LD.nz - 1, Math.ceil((cz + R - LD.z0) / c));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * nx + i, v = f(LD.x0 + i * c, LD.z0 + j * c);
        d[k] = mode === 'add' ? Math.max(d[k], v) : Math.min(d[k], -v);
      }
    }
  }
  function boxSD(cx, cz, hx, hz, ang) {
    const ca = Math.cos(ang || 0), sa = Math.sin(ang || 0);
    return (x, z) => {
      const rx = x - cx, rz = z - cz;
      const u = Math.abs(rx * ca + rz * sa) - hx, v = Math.abs(-rx * sa + rz * ca) - hz;
      const o = Math.hypot(Math.max(u, 0), Math.max(v, 0)), inn = Math.min(Math.max(u, v), 0);
      return -(o + inn);
    };
  }
  function ellSD(cx, cz, a, b, ang) {
    const ca = Math.cos(ang || 0), sa = Math.sin(ang || 0);
    return (x, z) => {
      const rx = x - cx, rz = z - cz;
      const u = (rx * ca + rz * sa) / a, v = (-rx * sa + rz * ca) / b;
      return (1 - Math.hypot(u, v)) * Math.min(a, b);
    };
  }
  function landD(x, z) {
    const d = LD.d;
    if (!d) return -LD.band;
    const fx = (x - LD.x0) / LD.cell, fz = (z - LD.z0) / LD.cell;
    if (!(fx >= 0 && fz >= 0 && fx < LD.nx - 1 && fz < LD.nz - 1)) return -LD.band;
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * LD.nx + i;
    const a = d[k], b = d[k + 1], c = d[k + LD.nx], e = d[k + LD.nx + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v;
  }
  const _gd = { x: 0, z: 0 };
  function landGrad(x, z) {
    const h = 1.25;
    const gx = (landD(x + h, z) - landD(x - h, z)) / (2 * h), gz = (landD(x, z + h) - landD(x, z - h)) / (2 * h);
    const l = Math.hypot(gx, gz) || 1;
    _gd.x = gx / l; _gd.z = gz / l;
    return _gd;
  }

  // ---------------------------------------------------------------------------
  // Terrain : hauteur et couleur selon la distance à la côte et la région
  // ---------------------------------------------------------------------------
  let FRAME = null; // repère de la houle (u le long de l'île, v vers le large sud) + table de côte
  function frameUV(x, z, out) {
    const rx = x - FRAME.ox, rz = z - FRAME.oz;
    out.u = rx * FRAME.ax + rz * FRAME.az;
    out.v = rx * FRAME.nx + rz * FRAME.nz;
    return out;
  }
  function coastV(u) {
    let fi = (u - FRAME.u0) / FRAME.du;
    fi = clamp(fi, 0, FRAME.vc.length - 1.001);
    const i = fi | 0, f = fi - i;
    return FRAME.vc[i] + (FRAME.vc[i + 1] - FRAME.vc[i]) * f;
  }
  const _uv = { u: 0, v: 0 };
  // côté exposé (plages et dunes de la côte sud-ouest) : 1 près de la côte sud, 0 ailleurs
  function southness(x, z) {
    if (!FRAME) return 0;
    frameUV(x, z, _uv);
    if (_uv.u < -10 * K || _uv.u > 860 * K) return 0;
    return sstep(-60 * K, -12 * K, _uv.v - coastV(_uv.u));
  }
  // zones spéciales (cercles) : marais salants, bois de pins, vignes, villages
  const ZONES = { marsh: [], pine: [], vine: [], town: [], noHouse: [] };
  function inZones(list, x, z) {
    let best = 0;
    for (let i = 0; i < list.length; i++) {
      const o = list[i], dx = x - o[0], dz = z - o[1];
      const q = 1 - (dx * dx + dz * dz) / (o[2] * o[2]);
      if (q > best) best = q;
    }
    return best;
  }
  let BANK = null; // banc de sable de Trousse-Chemise : { ax, az, bx, bz, w }
  function bankH(x, z) {
    if (!BANK) return -99;
    const ex = BANK.bx - BANK.ax, ez = BANK.bz - BANK.az, L2 = ex * ex + ez * ez;
    let t = ((x - BANK.ax) * ex + (z - BANK.az) * ez) / L2;
    t = clamp(t, 0, 1);
    const dx = x - (BANK.ax + ex * t), dz = z - (BANK.az + ez * t);
    const r = Math.hypot(dx, dz) / (BANK.w * (1 - 0.45 * t));
    const wob = vnoise(x * 0.08, z * 0.08, 7) * 0.5;
    return -0.25 - 1.6 * (r * r) + wob - 0.6 * t;
  }
  function groundH(x, z, d) {
    if (d === undefined) d = landD(x, z);
    let h;
    if (d <= 0) {
      h = -0.25 + 0.3 * d + 0.4 * (vnoise(x * 0.05, z * 0.05, 3) - 0.5);
      if (h < -14) h = -14;
    } else {
      const so = southness(x, z);
      const beach = Math.min(d, 9) * 0.16;
      const dune = so * 3.4 * sstep(6, 14, d) * (1 - sstep(26, 46, d)) * (0.75 + 0.5 * vnoise(x * 0.06, z * 0.06, 5));
      const inland = sstep(8, 30, d) * (0.6 + 1.6 * vnoise(x * 0.012, z * 0.012, 11) + 0.5 * vnoise(x * 0.05, z * 0.05, 12));
      h = beach + dune + inland;
      const marsh = inZones(ZONES.marsh, x, z);
      if (marsh > 0) h = lerp(h, Math.min(h, 0.75), sstep(0, 0.25, marsh));
    }
    if (BANK) {
      const b = bankH(x, z);
      if (b > h) h = b;
    }
    return h;
  }
  const C_SAND = rgb(0xf6d99c), C_WETSAND = rgb(0xd4b07e), C_MUD = rgb(0x9c8f74), C_ROCK = rgb(0x8d8478);
  const C_GRASS = rgb(0x8fd16a), C_GRASS2 = rgb(0x6fbf55), C_VINE = rgb(0x5aa648), C_FIELD = rgb(0xd8d873);
  const C_PINE = rgb(0x3f8f4a), C_DUNE = rgb(0xf3dca2), C_DUNEGR = rgb(0xb9cf78), C_TOWN = rgb(0xeee4d2), C_SEABED = rgb(0xd2c49a);
  const C_MARSH = rgb(0xa9b58e);
  function groundColor(x, z, d, h) {
    if (d <= 0 || h < 0.25) {
      // fond : sable clair (lagon turquoise à travers l'eau), plus foncé en profondeur ; côte nord vaseuse
      const so = southness(x, z);
      const base = mixc(C_MUD, C_SEABED, 0.35 + 0.65 * so);
      return mixc(base, C_WETSAND, sstep(-3, 0.2, h));
    }
    const so = southness(x, z);
    const n = vnoise(x * 0.09, z * 0.09, 21);
    // bande côtière : sable (sud, ouest) ou galets / vase (nord)
    if (d < 7) {
      const beachCol = mixc(mixc(C_ROCK, C_WETSAND, 0.45 + 0.4 * n), C_SAND, so);
      return mixc(C_WETSAND, beachCol, sstep(0.2, 1.4, h));
    }
    if (so > 0.2 && d < 40) {
      const dc = mixc(C_DUNE, C_DUNEGR, sstep(0.45, 0.7, n));
      return mixc(dc, C_GRASS, sstep(0.6, 1, (d - 26) / 14));
    }
    const town = inZones(ZONES.town, x, z);
    if (town > 0.15) return mixc(C_GRASS, C_TOWN, sstep(0.15, 0.35, town));
    const marsh = inZones(ZONES.marsh, x, z);
    if (marsh > 0) return mixc(C_GRASS, C_MARSH, sstep(0, 0.2, marsh));
    if (inZones(ZONES.pine, x, z) > 0) return mixc(C_PINE, C_GRASS2, n * 0.5);
    // parcelles : vignes (rangées), champs, prés
    // parcellaire tourné (~25°) et un peu ondulé : vignes en rangées, champs, prés
    const rx = x * 0.906 + z * 0.423, rz = -x * 0.423 + z * 0.906;
    const px = Math.floor(rx / 12 + 0.4 * Math.sin(rz * 0.03)), pz = Math.floor(rz / 9);
    const r = hash2(px, pz, 31);
    if (inZones(ZONES.vine, x, z) > 0 && r < 0.65) return ((Math.floor(rx * 0.9) & 1) ? C_VINE : mixc(C_VINE, C_FIELD, 0.4));
    if (r < 0.3) return mixc(C_FIELD, C_GRASS, 0.3 * n);
    if (r < 0.55) return mixc(C_VINE, C_GRASS2, 0.5);
    return mixc(C_GRASS, C_GRASS2, n);
  }
  // maillage de terrain sur [x0, x1] × [z0, z1] au pas st ; on saute les mailles toutes en eau profonde
  function terrainMesh(x0, z0, x1, z1, st) {
    const nx = Math.ceil((x1 - x0) / st) + 1, nz = Math.ceil((z1 - z0) / st) + 1;
    const H = new Float32Array(nx * nz), D = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * st, z = z0 + j * st;
        const d = landD(x, z);
        D[j * nx + i] = d;
        H[j * nx + i] = groundH(x, z, d);
      }
    }
    const used = new Int32Array(nx * nz).fill(-1);
    const pos = [], col = [], idx = [];
    const vid = (i, j) => {
      const k = j * nx + i;
      if (used[k] >= 0) return used[k];
      const x = x0 + i * st, z = z0 + j * st, h = H[k];
      used[k] = pos.length / 3;
      pos.push(x, h, z);
      const c = groundColor(x, z, D[k], h);
      col.push(c[0], c[1], c[2]);
      return used[k];
    };
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const k = j * nx + i;
        const mx = Math.max(D[k], D[k + 1], D[k + nx], D[k + nx + 1]);
        const hb = Math.max(H[k], H[k + 1], H[k + nx], H[k + nx + 1]);
        if (mx < -44 && hb < -2) continue;
        const a = vid(i, j), b = vid(i + 1, j), c = vid(i, j + 1), e = vid(i + 1, j + 1);
        idx.push(a, c, b, b, c, e);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }

  // ---------------------------------------------------------------------------
  // Maisons rétaises : murs blancs, toits de tuiles orangées, volets verts (instanciées, 3 variantes)
  // ---------------------------------------------------------------------------
  const C_WALL = 0xfbf7ee, C_ROOF = 0xe8743a, C_ROOF2 = 0xd9612e, C_SHUT = 0x2fa37a, C_SHUT2 = 0x4ab3c9, C_WIN = 0x3a3550, C_DOOR = 0x2b8f6c;
  function houseGeo(w, d, hWall, floors, shut, chimney) {
    const parts = [{ g: BOX(), c: C_WALL, m: M(0, hWall / 2, 0, 0, 0, 0, w, hWall, d) }];
    parts.push({ g: roofGeo(w + 0.5, d + 0.4, 1.5 + 0.1 * w), c: C_ROOF, m: M(0, hWall, 0) });
    const rows = floors;
    const nWin = Math.max(1, Math.round(w / 2.2));
    for (let f = 0; f < rows; f++) {
      const y = 1.1 + f * 2.2;
      for (let k = 0; k < nWin; k++) {
        const x = -w / 2 + (k + 0.5) * (w / nWin);
        if (f === 0 && k === (nWin >> 1)) {
          parts.push({ g: BOX(), c: C_DOOR, m: M(x, 0.95, d / 2 + 0.02, 0, 0, 0, 0.8, 1.9, 0.1) });
          continue;
        }
        parts.push({ g: BOX(), c: C_WIN, m: M(x, y, d / 2 + 0.02, 0, 0, 0, 0.6, 0.85, 0.08) });
        parts.push({ g: BOX(), c: shut, m: M(x - 0.48, y, d / 2 + 0.05, 0, 0, 0, 0.32, 0.95, 0.08) });
        parts.push({ g: BOX(), c: shut, m: M(x + 0.48, y, d / 2 + 0.05, 0, 0, 0, 0.32, 0.95, 0.08) });
        parts.push({ g: BOX(), c: C_WIN, m: M(x, y, -d / 2 - 0.02, 0, 0, 0, 0.6, 0.85, 0.08) });
      }
    }
    if (chimney) parts.push({ g: BOX(), c: 0xf1e7d6, m: M(w * 0.3, hWall + 1.3, 0, 0, 0, 0, 0.5, 1.4, 0.5) });
    // rose trémière / pied de mur
    parts.push({ g: BOX(), c: 0xd8d0bc, m: M(0, 0.12, 0, 0, 0, 0, w + 0.06, 0.24, d + 0.06) });
    return merge(parts);
  }

  // ---------------------------------------------------------------------------
  // Monuments
  // ---------------------------------------------------------------------------
  function octTower(parts, x, z, y0, h, r0, r1, col, n) {
    parts.push({ g: CYL(r1, r0, h, n || 8), c: col, m: M(x, y0 + h / 2, z, 0, PI / 8) });
  }
  // Phare des Baleines (tour octogonale grise de 57 m réels, lanterne) + bâtiment à sa base + vieille tour
  function buildBaleines(group, x, z, y, ox, oz) {
    const parts = [];
    const G = 0xbdb8ad, G2 = 0xa8a397;
    octTower(parts, x, z, y, 33, 2.7, 1.85, G, 8);
    // bandeaux de pierre
    for (const hh of [10, 20, 30]) parts.push({ g: CYL(2.7 - (2.7 - 1.85) * hh / 33 + 0.12, 2.7 - (2.7 - 1.85) * hh / 33 + 0.12, 0.35, 8), c: G2, m: M(x, y + hh, z, 0, PI / 8) });
    parts.push({ g: CYL(2.45, 2.0, 0.9, 8), c: G2, m: M(x, y + 33.4, z, 0, PI / 8) }); // corniche
    parts.push({ g: CYL(2.5, 2.5, 0.25, 12), c: 0x3a3550, m: M(x, y + 34.0, z) }); // galerie
    parts.push({ g: CYL(1.25, 1.25, 2.0, 12), c: 0xfff3a0, m: M(x, y + 35.1, z) }); // lanterne
    parts.push({ g: CONE(1.45, 1.4, 12), c: 0xc0392b, m: M(x, y + 36.8, z) }); // dôme rouge
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      parts.push({ g: BOX(), c: 0x3a3550, m: M(x + Math.cos(a) * 2.45, y + 34.55, z + Math.sin(a) * 2.45, 0, -a, 0, 0.08, 0.9, 0.08) });
    }
    // fenêtres
    for (let k = 0; k < 5; k++) parts.push({ g: BOX(), c: C_WIN, m: M(x, y + 5 + k * 6, z + (2.6 - k * 0.15), 0, 0, 0, 0.45, 0.8, 0.12) });
    // bâtiment des gardiens (en L) autour du pied
    parts.push({ g: BOX(), c: 0xd9d3c4, m: M(x, y + 2.4, z + 6.5, 0, 0, 0, 14, 4.8, 6) });
    parts.push({ g: BOX(), c: 0xd9d3c4, m: M(x - 6.5, y + 2.4, z, 0, 0, 0, 5, 4.8, 12) });
    parts.push({ g: BOX(), c: 0x8b8578, m: M(x, y + 4.95, z + 6.5, 0, 0, 0, 14.3, 0.3, 6.3) });
    parts.push({ g: BOX(), c: 0x8b8578, m: M(x - 6.5, y + 4.95, z, 0, 0, 0, 5.3, 0.3, 12.3) });
    // vieille tour des Baleines (1682), plus trapue, à quelques mètres
    octTower(parts, ox, oz, y, 19, 3.6, 2.9, 0xc7bfae, 8);
    parts.push({ g: CYL(3.2, 3.2, 0.6, 8), c: 0x9d9686, m: M(ox, y + 19.3, oz, 0, PI / 8) });
    parts.push({ g: CYL(1.2, 1.4, 1.6, 8), c: 0x9d9686, m: M(ox, y + 20.4, oz, 0, PI / 8) });
    const g = merge(parts);
    const m = new THREE.Mesh(g, vcMat());
    const o = new THREE.Mesh(g, ink());
    group.add(m, o);
    // faisceau tournant (visible surtout dans la tempête)
    return lighthouseBeam(group, x, y + 35.1, z, 70);
  }
  let BEAM_TEX = null; // dégradé le long du faisceau (opaque à la lanterne, nul au bout)
  function lighthouseBeam(group, x, y, z, len) {
    const beams = new THREE.Group();
    beams.position.set(x, y, z);
    if (!BEAM_TEX) {
      const n = 64, data = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) { const v = Math.pow(i / (n - 1), 2.2) * 255; data.set([v, v, v, 255], i * 4); }
      BEAM_TEX = new THREE.DataTexture(data, 1, n, THREE.RGBAFormat);
      BEAM_TEX.magFilter = BEAM_TEX.minFilter = THREE.LinearFilter;
      BEAM_TEX.needsUpdate = true;
    }
    const mat = new THREE.MeshBasicMaterial({ color: 0xfff3c4, alphaMap: BEAM_TEX, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    mat.userData.noUnderwater = true;
    const bg = new THREE.ConeGeometry(len * 0.09, len, 16, 1, true);
    bg.translate(0, -len / 2, 0);
    bg.rotateZ(PI / 2);
    for (const sgn of [0, 1]) {
      const b = new THREE.Mesh(bg, mat);
      b.rotation.y = sgn * PI;
      b.rotation.z = -0.04;
      beams.add(b);
    }
    group.add(beams);
    return { beams, mat };
  }
  // phare en mer : tour cylindrique sur un rocher (bandes de couleur)
  function seaLighthouse(group, x, z, h, bands, rockR) {
    const parts = [];
    parts.push({ g: CYL(rockR * 0.75, rockR, 4.5, 9), c: 0x6f6658, m: M(x, -2.6, z) });
    parts.push({ g: CYL(rockR * 0.55, rockR * 0.75, 1.2, 9), c: 0x857b6b, m: M(x, 0.25, z) });
    const n = bands.length, bh = h / n;
    for (let k = 0; k < n; k++) parts.push({ g: CYL(1.5 - 0.25 * (k + 1) / n, 1.5 - 0.25 * k / n, bh, 10), c: bands[k], m: M(x, 0.85 + bh * (k + 0.5), z) });
    parts.push({ g: CYL(1.55, 1.55, 0.25, 10), c: 0x3a3550, m: M(x, 0.85 + h + 0.12, z) });
    parts.push({ g: CYL(0.8, 0.8, 1.2, 10), c: 0xfff3a0, m: M(x, 0.85 + h + 0.85, z) });
    parts.push({ g: CONE(0.95, 0.9, 10), c: bands[n - 1], m: M(x, 0.85 + h + 1.9, z) });
    const g = merge(parts);
    group.add(new THREE.Mesh(g, vcMat()), new THREE.Mesh(g, ink()));
    return lighthouseBeam(group, x, 0.85 + h + 0.85, z, 50);
  }
  // clocher d'Ars : flèche noire et blanche (amer pour les marins)
  function arsSpire(parts, x, z, y) {
    parts.push({ g: BOX(), c: 0xd8cfbd, m: M(x + 3.5, y + 3, z, 0, 0, 0, 11, 6, 6) }); // nef
    parts.push({ g: roofGeo(6.4, 11.4, 2.4), c: 0x9a8f80, m: M(x + 3.5, y + 6, z, 0, PI / 2) });
    parts.push({ g: BOX(), c: 0xd8cfbd, m: M(x, y + 5, z, 0, 0, 0, 4.2, 10, 4.2) }); // tour
    parts.push({ g: CYL(2.1, 2.5, 4.5, 8), c: 0xfafafa, m: M(x, y + 12.2, z, 0, PI / 8) }); // base blanche
    parts.push({ g: CONE(2.1, 6.5, 8), c: 0xfafafa, m: M(x, y + 17.7, z, 0, PI / 8) });
    parts.push({ g: CONE(1.25, 7.2, 8), c: 0x22212b, m: M(x, y + 23.4, z, 0, PI / 8) }); // pointe noire
    for (const s of [-1, 1]) for (const t of [-1, 1]) parts.push({ g: CONE(0.35, 2.4, 6), c: 0xfafafa, m: M(x + s * 1.9, y + 11.3, z + t * 1.9) });
    parts.push({ g: CYL(0.5, 0.5, 0.12, 12), c: 0xffffff, m: M(x, y + 13.5, z + 2.4, PI / 2) }); // horloge
  }
  // église à tour carrée (Sainte-Marie, Saint-Martin, Bois-Plage)
  function church(parts, x, z, y, h, ruin) {
    parts.push({ g: BOX(), c: 0xd8cfbd, m: M(x + 4, y + 3, z, 0, 0, 0, 12, 6, 6.5) });
    if (!ruin) parts.push({ g: roofGeo(7, 12.4, 2.6), c: 0xd06a3a, m: M(x + 4, y + 6, z, 0, PI / 2) });
    else for (let k = 0; k < 4; k++) parts.push({ g: BOX(), c: 0xcfc4ad, m: M(x + 0 + k * 3.4, y + 7.5, z + 3.2, 0, 0, 0, 0.9, 3 + (k % 2) * 2, 0.9) });
    parts.push({ g: BOX(), c: 0xd2c8b3, m: M(x, y + h / 2, z, 0, 0, 0, 4.6, h, 4.6) });
    parts.push({ g: BOX(), c: 0x3a3550, m: M(x, y + h - 2, z + 2.31, 0, 0, 0, 1.1, 1.8, 0.1) });
    parts.push({ g: CONE(3.4, 3.2, 4), c: 0x7f7a70, m: M(x, y + h + 1.6, z, 0, PI / 4) });
  }

  // Pont de l'île de Ré : tablier courbe (relevé au-dessus du chenal), nombreuses piles évasées, lampadaires
  function buildBridge(group, pts, crossX, crossZ, halfGap, obstacles) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new V3(p[0], 0, p[1])), false, 'centripetal');
    const N = 160;
    const P = [], T = [];
    let tc = 0, best = 1e9;
    for (let i = 0; i <= N; i++) {
      const p = curve.getPoint(i / N);
      P.push(p);
      const d = Math.hypot(p.x - crossX, p.z - crossZ);
      if (d < best) { best = d; tc = i / N; }
    }
    const L = curve.getLength();
    const yEnd = 3.2, yTop = 15.5;
    const yAt = (t) => {
      const u = (t - tc) / 0.42;
      const b = Math.abs(u) >= 1 ? 0 : Math.pow(Math.cos(u * PI * 0.5), 1.3);
      const ends = sstep(0, 0.06, t) * sstep(0, 0.06, 1 - t);
      return lerp(1.5, yEnd + (yTop - yEnd) * b, ends);
    };
    for (let i = 0; i <= N; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(N, i + 1)];
      const tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1;
      T.push([tx / l, tz / l]);
      P[i].y = yAt(i / N);
    }
    // tablier : section en caisson (largeur 7, épaisseur 1.3) extrudée le long de la courbe
    const prof = [[-3.6, 0], [3.6, 0], [3.0, -1.3], [-3.0, -1.3]];
    const pos = [], col = [], idx = [];
    const cTop = rgb(0x9a9a9e), cSide = rgb(0xc9c6bf), cUnder = rgb(0x8c8a86);
    for (let i = 0; i <= N; i++) {
      const p = P[i], t = T[i];
      const rx = -t[1], rz = t[0];
      for (let k = 0; k < 4; k++) {
        const q = prof[k];
        pos.push(p.x + rx * q[0], p.y + q[1], p.z + rz * q[0]);
        const c = k < 2 ? cTop : cSide;
        col.push(c[0], c[1], c[2]);
      }
    }
    for (let i = 0; i < N; i++) {
      const a = i * 4, b = (i + 1) * 4;
      const quad = (p0, p1) => idx.push(a + p0, b + p0, a + p1, a + p1, b + p0, b + p1);
      quad(1, 0); quad(0, 3); quad(3, 2); quad(2, 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // piles + parapets + lampadaires
    const parts = [];
    const spacing = 9.5;
    let sAcc = 0, next = 6;
    for (let i = 1; i <= N; i++) {
      sAcc += P[i].distanceTo(P[i - 1]) || Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);
      if (sAcc < next) continue;
      next += spacing;
      const p = P[i], t = T[i], ang = Math.atan2(t[0], t[1]);
      const dc = Math.hypot(p.x - crossX, p.z - crossZ);
      if (dc < halfGap) continue; // grande travée au-dessus du chenal
      const top = p.y - 1.3, bot = -9;
      const h = top - bot;
      parts.push({ g: BOX(), c: 0xc4c0b6, m: M(p.x, bot + h / 2, p.z, 0, ang, 0, 1.6, h, 2.4) });
      parts.push({ g: CYL(0.1, 1.2, 1.6, 4), c: 0xbcb8ad, m: M(p.x, top - 0.8, p.z, 0, ang + PI / 4, 0, 1.6, 1, 2.6) }); // chapiteau évasé
      if (landD(p.x, p.z) < 0) obstacles.push({ x: p.x, z: p.z, r: 1.9, kind: 'pile' });
    }
    for (let i = 0; i <= N; i += 2) {
      const p = P[i], t = T[i], ang = Math.atan2(t[0], t[1]);
      for (const s of [-1, 1]) {
        parts.push({ g: BOX(), c: 0xe3e0d8, m: M(p.x - t[1] * 3.45 * s, p.y + 0.45, p.z + t[0] * 3.45 * s, 0, ang, 0, 0.18, 0.9, (L / N) * 2.05) });
        if (i % 8 === 0) {
          parts.push({ g: CYL(0.07, 0.09, 4.2, 5), c: 0x9b9fa8, m: M(p.x - t[1] * 3.45 * s, p.y + 2.1, p.z + t[0] * 3.45 * s) });
          parts.push({ g: BOX(), c: 0xfff4c4, m: M(p.x - t[1] * 3.1 * s, p.y + 4.2, p.z + t[0] * 3.1 * s, 0, ang, 0, 0.7, 0.18, 0.3) });
        }
      }
    }
    const g2 = merge(parts);
    group.add(new THREE.Mesh(g, vcMat()), new THREE.Mesh(g, inkThin()), new THREE.Mesh(g2, vcMat()), new THREE.Mesh(g2, inkThin()));
    return { P, T, N, L, yAt };
  }

  // Saint-Martin : port à îlot central, jetées et phare de port, citadelle carrée à 4 bastions, enceinte de Vauban
  function starWall(parts, cx, cz, R, n, h, rot, col, open) {
    // enceinte en étoile : n bastions (pointes) ; murs = boîtes le long du contour
    const pts = [];
    for (let k = 0; k < n * 2; k++) {
      const a = rot + (k / (n * 2)) * TAU;
      const r = k % 2 ? R * 0.78 : R;
      pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
    for (let k = 0; k < pts.length; k++) {
      if (open && open(k)) continue;
      const a = pts[k], b = pts[(k + 1) % pts.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), ang = Math.atan2(b[0] - a[0], b[1] - a[1]);
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      const y = Math.max(0.2, groundH(mx, mz));
      parts.push({ g: BOX(), c: col, m: M(mx, y + h / 2 - 1, mz, 0, ang, 0, 1.6, h + 2, L + 1.2) });
      parts.push({ g: BOX(), c: 0x8fbf5a, m: M(mx, y + h + 0.95, mz, 0, ang, 0, 1.2, 0.12, L + 0.8) });
    }
    return pts;
  }

  // ---------------------------------------------------------------------------
  // Instances
  // ---------------------------------------------------------------------------
  function instanced(geo, mat, list, outline) {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
    im.count = list.length;
    for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i]);
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    const out = [im];
    if (outline && list.length) {
      const o = new THREE.InstancedMesh(geo, outline, list.length);
      for (let i = 0; i < list.length; i++) o.setMatrixAt(i, list[i]);
      o.frustumCulled = false;
      out.push(o);
    }
    return out;
  }
  function pineGeo() {
    const parts = [];
    parts.push({ g: CYL(0.18, 0.3, 7, 6), c: 0x8a5a3a, m: M(0.4, 3.5, 0, 0, 0, -0.08) });
    parts.push({ g: new THREE.SphereGeometry(2.6, 9, 6), c: 0x2f7d3c, m: M(0.9, 7.6, 0, 0, 0, 0, 1.25, 0.5, 1.15) });
    parts.push({ g: new THREE.SphereGeometry(1.9, 8, 5), c: 0x3d9a4a, m: M(1.6, 8.3, 0.6, 0, 0, 0, 1.15, 0.5, 1.1) });
    parts.push({ g: new THREE.SphereGeometry(1.6, 8, 5), c: 0x37904a, m: M(-0.4, 7.9, -0.6, 0, 0, 0, 1.2, 0.5, 1.05) });
    return merge(parts);
  }
  function tamariskGeo() {
    const parts = [];
    parts.push({ g: CYL(0.12, 0.2, 2.2, 5), c: 0x7a5236, m: M(0, 1.1, 0) });
    parts.push({ g: new THREE.SphereGeometry(1.3, 8, 6), c: 0x7fbf62, m: M(0, 2.6, 0, 0, 0, 0, 1, 0.8, 1) });
    parts.push({ g: new THREE.SphereGeometry(0.9, 7, 5), c: 0xe39ac0, m: M(0.6, 3.1, 0.2, 0, 0, 0, 1, 0.7, 1) });
    return merge(parts);
  }
  function hollyhockGeo() {
    const parts = [];
    const cols = [0xff6fa8, 0xff3b6b, 0xffffff, 0xffc0dc];
    for (let k = 0; k < 3; k++) {
      const x = (k - 1) * 0.25;
      parts.push({ g: CYL(0.03, 0.04, 1.8, 4), c: 0x4f9a3a, m: M(x, 0.9, 0) });
      for (let f = 0; f < 4; f++) parts.push({ g: new THREE.SphereGeometry(0.11, 5, 4), c: cols[(k + f) % 4], m: M(x, 0.9 + f * 0.25, 0.05) });
    }
    return merge(parts);
  }
  // table ostréicole : cadre bas + poches noires
  function oysterGeo() {
    const parts = [];
    parts.push({ g: BOX(), c: 0x8a7a62, m: M(0, 0.25, 0, 0, 0, 0, 2.6, 0.06, 0.7) });
    for (const x of [-1.15, 0, 1.15]) for (const z of [-0.3, 0.3]) parts.push({ g: BOX(), c: 0x7a6a54, m: M(x, 0.0, z, 0, 0, 0, 0.07, 0.5, 0.07) });
    for (let k = 0; k < 3; k++) parts.push({ g: new THREE.SphereGeometry(0.42, 7, 4), c: k % 2 ? 0x4a5560 : 0x3e4852, m: M(-0.85 + k * 0.85, 0.33, 0, 0, 0, 0, 1, 0.28, 0.75) });
    return merge(parts);
  }
  // pieu de bouchot couvert de moules
  function bouchotGeo() {
    const parts = [];
    parts.push({ g: CYL(0.14, 0.14, 3.4, 6), c: 0x6d5b45, m: M(0, 0.2, 0) });
    parts.push({ g: CYL(0.28, 0.24, 1.9, 7), c: 0x23263a, m: M(0, -0.4, 0) });
    for (let k = 0; k < 5; k++) parts.push({ g: new THREE.SphereGeometry(0.14, 5, 4), c: k % 2 ? 0x2d3150 : 0x3b3f63, m: M(Math.cos(k * 2.3) * 0.24, -0.9 + k * 0.38, Math.sin(k * 2.3) * 0.24) });
    parts.push({ g: new THREE.SphereGeometry(0.15, 5, 4), c: 0x3e8a43, m: M(0.12, 0.62, 0.1, 0, 0, 0, 1, 0.5, 1) }); // algues
    return merge(parts);
  }
  // tas de sel (marais salants)
  function saltGeo() {
    return merge([{ g: CONE(0.9, 1.0, 9), c: 0xffffff, m: M(0, 0.5, 0) }, { g: CONE(0.5, 0.4, 7), c: 0xf7f3ea, m: M(0.6, 0.2, 0.3) }]);
  }

  // ---------------------------------------------------------------------------
  // Pluie (1 draw call) : traits qui tombent en boucle dans une boîte autour de la caméra
  // ---------------------------------------------------------------------------
  function makeRain(n) {
    const pos = new Float32Array(n * 6), seed = new Float32Array(n * 2 * 3);
    for (let i = 0; i < n; i++) {
      const x = Math.random(), y = Math.random(), z = Math.random();
      for (let k = 0; k < 2; k++) {
        pos.set([x, y, z], (i * 2 + k) * 3);
        seed.set([k, Math.random(), 0], (i * 2 + k) * 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uCam: { value: new V3() }, uTime: { value: 0 }, uAmt: { value: 0 }, uWind: { value: new THREE.Vector2(4, -3) }, uFlash: { value: 0 } },
      vertexShader: `
        uniform vec3 uCam; uniform float uTime; uniform vec2 uWind; attribute vec3 aSeed; varying float vA;
        void main() {
          vec3 B = vec3(46.0, 30.0, 46.0);
          float fall = 21.0 + 6.0 * aSeed.y;
          vec3 p = position * B;
          p.y -= uTime * fall;
          p.xz += uWind * uTime;
          vec3 base = uCam - B * 0.5;
          p = base + mod(p - base, B);
          vec3 dir = normalize(vec3(uWind.x, -fall, uWind.y));
          p -= dir * aSeed.x * (0.9 + 0.6 * aSeed.y);
          vA = 1.0 - smoothstep(14.0, 23.0, length(p.xz - uCam.xz));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        uniform float uAmt; uniform float uFlash; varying float vA;
        void main() { gl_FragColor = vec4(mix(vec3(0.72, 0.78, 0.9), vec3(1.0), uFlash), 0.55 * uAmt * vA); }`,
      transparent: true, depthWrite: false, fog: false,
    });
    mat.userData.noUnderwater = true;
    const ls = new THREE.LineSegments(g, mat);
    ls.frustumCulled = false;
    ls.renderOrder = 30;
    ls.name = 'TT.Re.rain';
    return ls;
  }
  // éclair : ligne brisée (régénérée à chaque coup)
  function makeBolt() {
    const n = 24;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3 * 2), 3));
    const mat = new THREE.LineBasicMaterial({ color: 0xf4f0ff, transparent: true, opacity: 0, fog: false, depthWrite: false });
    mat.userData.noUnderwater = true;
    const l = new THREE.LineSegments(g, mat);
    l.frustumCulled = false;
    l.renderOrder = 25;
    return l;
  }
  function shapeBolt(l, x, z, top, rnd) {
    const a = l.geometry.attributes.position.array;
    let px = x, py = top, pz = z, k = 0;
    const n = a.length / 6;
    for (let i = 0; i < n; i++) {
      const nx = px + (rnd() - 0.5) * 14, ny = py - top / n * (0.7 + rnd() * 0.6), nz = pz + (rnd() - 0.5) * 14;
      a[k++] = px; a[k++] = py; a[k++] = pz; a[k++] = nx; a[k++] = Math.max(0, ny); a[k++] = nz;
      px = nx; py = ny; pz = nz;
    }
    l.geometry.attributes.position.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Sons synthétisés (WebAudio, branchés sur le bus d'effets de TT.Audio) : vent, pluie, tonnerre, rouleaux,
  // mouettes, « splotch »
  // ---------------------------------------------------------------------------
  const SND = { ok: false, ctx: null, out: null, noise: null, wind: null, rain: null, nodes: [] };
  function sndInit() {
    const AU = TT.Audio;
    if (SND.ok || !AU || !AU.ready || !AU.context) return SND.ok;
    try {
      const ctx = AU.context;
      const N = AU._debug && AU._debug.N;
      const out = N && (N.sfxBus || N.master);
      if (!out) return false;
      const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      let b0 = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b0 = 0.97 * b0 + 0.03 * w; d[i] = w * 0.5 + b0 * 2.2; }
      SND.ctx = ctx; SND.out = out; SND.noise = buf;
      const loop = (type, f, q, g0) => {
        const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
        const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
        const g = ctx.createGain(); g.gain.value = g0;
        s.connect(fl); fl.connect(g); g.connect(out); s.start();
        SND.nodes.push(s, fl, g);
        return { s, fl, g };
      };
      SND.wind = loop('bandpass', 420, 0.8, 0);
      SND.gust = ctx.createOscillator(); SND.gust.frequency.value = 0.13;
      const gg = ctx.createGain(); gg.gain.value = 220; SND.gust.connect(gg); gg.connect(SND.wind.fl.frequency); SND.gust.start();
      SND.nodes.push(SND.gust, gg);
      SND.rain = loop('highpass', 2600, 0.5, 0);
      SND.surf = loop('lowpass', 260, 0.7, 0);
      SND.ok = true;
    } catch (e) { SND.ok = false; }
    return SND.ok;
  }
  function sndSet(node, v, tc) {
    if (!node) return;
    const now = SND.ctx.currentTime;
    node.g.gain.cancelScheduledValues(now);
    node.g.gain.setTargetAtTime(v, now, tc || 0.4);
  }
  function burst(t0, dur, type, f0, f1, q, peak, attack) {
    const ctx = SND.ctx;
    const s = ctx.createBufferSource(); s.buffer = SND.noise; s.loop = true;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.Q.value = q;
    fl.frequency.setValueAtTime(f0, t0); fl.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + (attack || 0.01));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(fl); fl.connect(g); g.connect(SND.out);
    s.start(t0, Math.random() * 1.5); s.stop(t0 + dur + 0.05);
  }
  function thunder(delay, k) {
    if (!SND.ok) return;
    const t0 = SND.ctx.currentTime + delay;
    burst(t0, 0.35, 'highpass', 1800, 600, 0.6, 0.22 * k, 0.005); // claquement
    burst(t0 + 0.05, 3.2 + 1.5 * Math.random(), 'lowpass', 320, 45, 0.9, 0.75 * k, 0.12); // roulement
    burst(t0 + 0.6, 2.2, 'lowpass', 180, 40, 1.2, 0.45 * k, 0.3);
  }
  function roller(k) {
    if (!SND.ok) return;
    burst(SND.ctx.currentTime, 1.6, 'bandpass', 900, 220, 0.7, 0.35 * k, 0.15);
  }
  function gullCall(k) {
    if (!SND.ok) return;
    const ctx = SND.ctx, t0 = ctx.currentTime;
    for (let r = 0; r < 3; r++) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      const t = t0 + r * 0.2;
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(1500, t); o.frequency.exponentialRampToValueAtTime(950, t + 0.16);
      const fl = ctx.createBiquadFilter(); fl.type = 'bandpass'; fl.frequency.value = 1800; fl.Q.value = 3;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08 * k, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
      o.connect(fl); fl.connect(g); g.connect(SND.out); o.start(t); o.stop(t + 0.2);
    }
  }
  function splotch(k) {
    if (!SND.ok) return;
    const ctx = SND.ctx, t0 = ctx.currentTime;
    burst(t0, 0.18, 'lowpass', 900, 200, 2, 0.4 * k, 0.004);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(300, t0); o.frequency.exponentialRampToValueAtTime(90, t0 + 0.15);
    g.gain.setValueAtTime(0.25 * k, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
    o.connect(g); g.connect(SND.out); o.start(t0); o.stop(t0 + 0.2);
  }
  function sndStop() {
    for (const n of SND.nodes) { try { if (n.stop) n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} }
    SND.nodes.length = 0;
    SND.ok = false; SND.wind = SND.rain = SND.surf = null;
  }
  Re.sfx = { gull: gullCall, splotch, thunder, roller, init: sndInit };
  // outils partagés avec re_life.js
  Re._util = { merge, M, rgb, vcMat, inkMat, roofGeo, BOX, CYL, CONE, hash2, vnoise, CK };

  // ---------------------------------------------------------------------------
  // Météo : palettes soleil / tempête (interpolées le long du parcours)
  // ---------------------------------------------------------------------------
  const SUNNY = {
    top: 0x1592de, mid: 0x6dcff3, horizon: 0xd6f1f2, warm: 0xffd6b0, glow: 0xfff3c4, disc: 1,
    cLight: 0xffffff, cMid: 0xe9f1fb, cShade: 0xb3c6e6, cRim: 0xffffff,
    fog: 0xcdebf0, fogNear: 320, fogFar: 2300,
    sun: 0xfff2da, sunI: 1.22, hemiS: 0x8fe0ea, hemiG: 0xffe3c0, hemiI: 0.65,
    deep: 0x0a78a6, mid2: 0x16b0c9, shallow: 0x5fe3d3,
  };
  const STORMY = {
    top: 0x0c0e1a, mid: 0x232841, horizon: 0x3d4459, warm: 0x3a3a4c, glow: 0x5c6280, disc: 0,
    cLight: 0x4a4e66, cMid: 0x30344a, cShade: 0x181a28, cRim: 0x6b7090,
    fog: 0x363c50, fogNear: 30, fogFar: 560,
    sun: 0x8f9cc0, sunI: 0.42, hemiS: 0x4f5a7c, hemiG: 0x30333f, hemiI: 0.62,
    deep: 0x0a2430, mid2: 0x1a434f, shallow: 0x3a6a6e,
  };
  const _ca = new THREE.Color(), _cb = new THREE.Color();
  const SEABED = ['sand', 'rocks', 'corals', 'kelp', 'small'];
  function lerpHex(target, a, b, t) {
    _ca.setHex(a); _cb.setHex(b);
    target.setRGB(_ca.r + (_cb.r - _ca.r) * t, _ca.g + (_cb.g - _ca.g) * t, _ca.b + (_cb.b - _ca.b) * t);
    return target;
  }

  // ---------------------------------------------------------------------------
  // build
  // ---------------------------------------------------------------------------
  Re.build = function (scene, root, opts) {
    opts = opts || {};
    const low = opts.quality === 'low';
    const course = opts.course || TT.Course;
    const rnd = TT.rng(9017);
    const group = new THREE.Group();
    group.name = 'TT.Re';
    root.add(group);
    const W = { group, obstacles: [], lands: [], beams: [], spots: {} };
    // bâtiments pour la marche (disques { x, z, r, top }) : on ne traverse pas les murs
    const footSolids = [];
    const solid = (x, z, r, top) => footSolids.push({ x, z, r, top: top == null ? undefined : top });
    const t0 = performance.now();

    // --- repère de la houle : axe pointe de Sablanceaux → phare des Baleines, n vers le large sud ---
    {
      const E = PL['Pointe de Sablanceaux'], B = PL['Phare des Baleines'];
      let ax = B[0] - E[0], az = B[1] - E[1];
      const l = Math.hypot(ax, az); ax /= l; az /= l;
      let nx = -az, nz = ax;
      const sm = PL['Sainte-Marie-de-Ré'];
      if ((sm[0] - E[0]) * nx + (sm[1] - E[1]) * nz < 0) { nx = -nx; nz = -nz; }
      FRAME = { ox: E[0], oz: E[1], ax, az, nx, nz, u0: -60 * K, du: 40 * K, vc: [] };
      const re = GEO.polys.re;
      const NVC = 24;
      for (let i = 0; i < NVC; i++) {
        const u = FRAME.u0 + i * FRAME.du;
        let m = -1e9;
        for (const p of re) {
          frameUV(p[0], p[1], _uv);
          if (Math.abs(_uv.u - u) < FRAME.du * 0.75 && _uv.v > m) m = _uv.v;
        }
        FRAME.vc.push(m > -1e8 ? m : 0);
      }
      // lissage (enveloppe : max avec les voisins pondérés)
      const v0 = FRAME.vc.slice();
      for (let i = 0; i < NVC; i++) FRAME.vc[i] = Math.max(v0[i], 0.5 * ((v0[i - 1] != null ? v0[i - 1] : v0[i]) + (v0[i + 1] != null ? v0[i + 1] : v0[i])));
      W.frame = FRAME;
    }

    // --- zones (cercles : x, z, rayon) ---
    const g = (n, dx, dz) => A(n, (dx || 0) * K, (dz || 0) * K);
    ZONES.marsh = [
      [...g('Loix', -18, 4), 34], [...g('Loix', 14, 12), 22], [...g('Ars-en-Ré', 14, -30), 30], [...g('Les Portes-en-Ré', 8, 40), 26],
      [...g('Saint-Clément-des-Baleines', 34, -2), 26], [...g('La Couarde-sur-Mer', -40, -22), 24], [...g('Le Martray', 20, -18), 18],
    ];
    ZONES.pine = [
      [...g('Trousse Chemise', -12, -10), 20], [...g('Plage de la Loge', -10, 4), 16], [...g('Les Portes-en-Ré', -26, -16), 22],
      [...g('Plage du Petit Sergent', -6, -18), 24], [...g('Plage des Gollandières', -6, -20), 26], [...g('Plage du Peu des Hommes', -4, -16), 18],
      [...g('Plage de Montamer', 0, -18), 16], [...g('Le Gillieux', 6, 6), 14],
    ];
    ZONES.vine = [[...g('Le Bois-Plage-en-Ré', 0, -14), 50], [...g('La Couarde-sur-Mer', 18, -10), 34], [...g('Sainte-Marie-de-Ré', -40, -40), 50], [...g('La Flotte', 20, 50), 40]];
    const TOWNS = [
      ['Saint-Martin-de-Ré', 0, 0, 30, 26], ['La Flotte', -4, 6, 18, 15], ['Rivedoux-Plage', -4, -4, 17, 13], ['Sainte-Marie-de-Ré', 0, -4, 20, 16],
      ['La Noue', 0, 0, 12, 8], ['Le Bois-Plage-en-Ré', 0, 0, 18, 14], ['La Couarde-sur-Mer', 0, 0, 17, 13], ['Ars-en-Ré', 0, 0, 20, 17],
      ['Saint-Clément-des-Baleines', 0, 0, 16, 12], ['Les Portes-en-Ré', 0, 0, 16, 12], ['Loix', 0, 0, 13, 10], ['Le Gillieux', 0, 0, 9, 5],
    ];
    for (const L of [ZONES.marsh, ZONES.pine, ZONES.vine]) for (const z of L) z[2] *= K;
    for (const t of TOWNS) { t[3] *= K; t[4] = Math.round(t[4] * Math.sqrt(K)); }
    ZONES.town = TOWNS.map((t) => [...g(t[0], t[1], t[2]), t[3]]);

    // --- banc de sable de Trousse-Chemise (banc du Bûcheron) : crête sablonneuse peu profonde vers le nord-est ---
    {
      const tip = ll(46.2345, -1.4752), end = ll(46.2478, -1.4555);
      BANK = { ax: tip[0], az: tip[1], bx: end[0], bz: end[1], w: 12 };
    }

    // --- champ de distance (terre) + retouches : port de Saint-Martin (bassin + îlot), îlots du banc émergés ---
    buildSDF([GEO.polys.re, GEO.polys.main, GEO.polys.oleron, GEO.polys.aix]);
    {
      const hb = ll(46.2052, -1.3655);
      const ang = 0.35;
      sdfOp(hb[0], hb[1], 22, boxSD(hb[0], hb[1], 8.5, 5, ang), 'sub'); // bassin
      const ent = ll(46.2068, -1.3651);
      sdfOp(ent[0], ent[1], 14, boxSD(ent[0], ent[1] - 2, 2.6, 7, 0.1), 'sub'); // chenal d'entrée
      sdfOp(hb[0], hb[1], 12, boxSD(hb[0] + 0.5, hb[1] + 0.6, 4.2, 2.1, ang), 'add'); // îlot central
      W.spots.harbour = { x: hb[0], z: hb[1], ang };
      // îlots de sable émergés du banc, posés hors de la piste
      const isl = [];
      const ex = BANK.bx - BANK.ax, ez = BANK.bz - BANK.az;
      for (let k = 0; k < 4; k++) {
        const t = 0.15 + k * 0.22;
        const x = BANK.ax + ex * t, z = BANK.az + ez * t;
        const dc = course && course.distanceToCenterline ? course.distanceToCenterline(x, z) : 99;
        if (dc < course.width * 0.5 + 10) continue;
        const a = 5 + 4 * rnd(), b = 2 + rnd() * 1.4, an = Math.atan2(ez, ex);
        sdfOp(x, z, a + 4, ellSD(x, z, a, b, an), 'add');
        isl.push([x, z, a]);
      }
      W.spots.bankIslets = isl;
    }

    // --- terrain : île, continent, Oléron, Aix ---
    const terr = new THREE.Group();
    terr.name = 'terrain';
    group.add(terr);
    const tmat = vcMat();
    const boxes = [[-680, -290, 210, 250, low ? 4 : 2.5], [-120, -560, 740, 360, low ? 7 : 5], [-380, 520, 360, 800, 6], [340, 600, 460, 740, 4]];
    for (const b of boxes) {
      for (let q = 0; q < 4; q++) b[q] *= K;
      const geo = terrainMesh(b[0], b[1], b[2], b[3], b[4]);
      const m = new THREE.Mesh(geo, tmat);
      m.frustumCulled = true;
      terr.add(m);
    }

    // --- maisons ---
    const houseGeos = [houseGeo(5.2, 4.2, 3.2, 1, C_SHUT, false), houseGeo(6.2, 4.6, 5.4, 2, C_SHUT, true), houseGeo(4.6, 4.0, 3.0, 1, C_SHUT2, true)];
    const houseLists = [[], [], []];
    const houseDiscs = [];
    const roofTint = [];
    function placeHouse(x, z, yaw, s, variant) {
      const d = landD(x, z);
      if (d < 4.5) return false;
      for (let i = 0; i < houseDiscs.length; i++) { const o = houseDiscs[i]; if ((o[0] - x) ** 2 + (o[1] - z) ** 2 < (o[2] + 3.4 * s) ** 2) return false; }
      for (const o of W.obstacles) if ((o.x - x) ** 2 + (o.z - z) ** 2 < 36) return false;
      if (inZones(ZONES.noHouse, x, z) > 0) return false;
      const y = groundH(x, z, d) - 0.2;
      houseLists[variant].push(M(x, y, z, 0, yaw, 0, s, s, s));
      houseDiscs.push([x, z, 3.4 * s]);
      solid(x, z, 2.6 * s);
      return true;
    }
    ZONES.noHouse = [[W.spots.harbour.x, W.spots.harbour.z, 13]];
    for (const t of TOWNS) {
      const c = g(t[0], t[1], t[2]);
      const R = t[3], n = t[4] * (low ? 0.6 : 1);
      const yaw0 = rnd() * PI;
      let placed = 0;
      for (let k = 0; k < n * 6 && placed < n; k++) {
        const r = R * Math.sqrt(rnd()), a = rnd() * TAU;
        // rues : positions accrochées à une grille tournée
        const gx = Math.round((Math.cos(a) * r) / 7) * 7, gz = Math.round((Math.sin(a) * r) / 6.2) * 6.2;
        const x = c[0] + gx * Math.cos(yaw0) - gz * Math.sin(yaw0), z = c[1] + gx * Math.sin(yaw0) + gz * Math.cos(yaw0);
        if (placeHouse(x + (rnd() - 0.5) * 1.2, z + (rnd() - 0.5) * 1.2, -yaw0 + (rnd() < 0.5 ? 0 : PI / 2) + (rnd() - 0.5) * 0.12, 0.85 + rnd() * 0.3, rnd() < 0.3 ? 1 : rnd() < 0.5 ? 2 : 0)) placed++;
      }
    }
    // maisons éparses le long des routes de l'île
    for (let k = 0; k < (low ? 30 : 70); k++) {
      const x = (-600 + rnd() * 760) * K, z = (-200 + rnd() * 400) * K;
      if (landD(x, z) < 12) continue;
      placeHouse(x, z, rnd() * PI, 0.8 + rnd() * 0.3, rnd() < 0.2 ? 1 : 0);
    }
    {
      // îlot central du port de Saint-Martin : trois maisons serrées
      const hb = W.spots.harbour, ca = Math.cos(hb.ang), sa = Math.sin(hb.ang);
      for (let k = -1; k <= 1; k++) {
        const lx = k * 2.6 + 0.5, lz = 0.6;
        const x = hb.x + lx * ca - lz * sa, z = hb.z + lx * sa + lz * ca;
        houseLists[k === 0 ? 1 : 0].push(M(x, Math.max(0.3, groundH(x, z)) - 0.2, z, 0, -hb.ang, 0, 0.55, 0.75, 0.55));
        solid(x, z, 1.5);
      }
    }
    for (let v = 0; v < 3; v++) {
      if (!houseLists[v].length) continue;
      const [im, io] = instanced(houseGeos[v], vcMat(), houseLists[v], inkThin());
      group.add(im, io);
    }

    // remparts (murs entre les pointes) et églises (tour + nef) : disques pour la marche
    function wallDiscs(pts, h, open) {
      for (let k = 0; k < pts.length; k++) {
        if (open && open(k)) continue;
        const a = pts[k], b = pts[(k + 1) % pts.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 1.4));
        const top = Math.max(0.2, groundH((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) + h; // un saut passe par-dessus
        for (let i = 0; i <= n; i++) solid(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, 0.95, top);
      }
    }
    function churchDiscs(x, z) {
      solid(x, z, 2.9);
      solid(x + 3.6, z, 3.3);
      solid(x + 7.4, z, 3.3);
    }

    // --- monuments ---
    const monParts = [];
    {
      // Saint-Martin : enceinte de Vauban (étoile), citadelle, église (ruines + clocher), jetées, phare du port
      const rc = ll(46.2010, -1.3678);
      const wallOpen = (k) => {
        const a = 0.2 + (k / 14) * TAU;
        return Math.sin(a) < -0.55; // ouvert côté mer (le port)
      };
      wallDiscs(starWall(monParts, rc[0], rc[1], 34 * K, 7, 2.6, 0.2, 0xd6cab0, wallOpen), 2.6, wallOpen);
      const cit = ll(46.2049, -1.3561);
      const cy = Math.max(0.4, groundH(cit[0], cit[1]));
      wallDiscs(starWall(monParts, cit[0], cit[1], 12, 4, 3.4, PI / 4, 0xcdbf9f), 3.4, null);
      for (let k = 0; k < 4; k++) monParts.push({ g: BOX(), c: 0xe8dcc4, m: M(cit[0] + (k % 2 ? 3 : -3), cy + 2, cit[1] + (k < 2 ? 3 : -3), 0, 0.3, 0, 4, 3.4, 2.4) });
      for (let k = 0; k < 4; k++) solid(cit[0] + (k % 2 ? 3 : -3), cit[1] + (k < 2 ? 3 : -3), 1.9);
      for (let k = 0; k < 4; k++) monParts.push({ g: roofGeo(4.4, 2.8, 1.4), c: 0x8d8a84, m: M(cit[0] + (k % 2 ? 3 : -3), cy + 3.7, cit[1] + (k < 2 ? 3 : -3), 0, 0.3) });
      const ch = ll(46.2036, -1.3668);
      church(monParts, ch[0], ch[1], groundH(ch[0], ch[1]) - 0.3, 15, true);
      churchDiscs(ch[0], ch[1]);
      const hb = W.spots.harbour;
      // quais du bassin
      const ca = Math.cos(hb.ang), sa = Math.sin(hb.ang);
      const quay = (lx, lz, w, d) => monParts.push({ g: BOX(), c: 0xcbbf9f, m: M(hb.x + lx * ca - lz * sa, 0.4, hb.z + lx * sa + lz * ca, 0, -hb.ang, 0, w, 2.4, d) });
      quay(0, 5.6, 17.6, 0.9); quay(0, -5.6, 17.6, 0.9); quay(-8.8, 0, 0.9, 11.6);
      const jet = ll(46.2074, -1.3647);
      monParts.push({ g: BOX(), c: 0xcbbf9f, m: M(jet[0] - 3, 0.6, jet[1] + 2, 0, 0.5, 0, 1.6, 2.4, 9) });
      monParts.push({ g: CYL(0.7, 0.85, 4.2, 10), c: 0xfafafa, m: M(jet[0], 2.6, jet[1]) });
      monParts.push({ g: CYL(0.72, 0.72, 1.0, 10), c: 0xd93a32, m: M(jet[0], 5.2, jet[1]) });
      // La Flotte : jetée et feu vert et blanc
      const lf = ll(46.1889, -1.3221);
      monParts.push({ g: BOX(), c: 0xcbbf9f, m: M(lf[0] - 3, 0.6, lf[1] + 1, 0, -0.9, 0, 1.6, 2.4, 9) });
      monParts.push({ g: CYL(0.6, 0.75, 3.6, 10), c: 0xfafafa, m: M(lf[0], 2.2, lf[1]) });
      monParts.push({ g: CYL(0.62, 0.62, 0.9, 10), c: 0x2fa37a, m: M(lf[0], 4.5, lf[1]) });
      // Ars : clocher noir et blanc ; Sainte-Marie, Bois-Plage, La Couarde, Les Portes : églises
      const ars = ll(46.2083, -1.5168);
      arsSpire(monParts, ars[0], ars[1], groundH(ars[0], ars[1]) - 0.3);
      churchDiscs(ars[0], ars[1]);
      for (const [n, h] of [['Sainte-Marie-de-Ré', 14], ['Le Bois-Plage-en-Ré', 11], ['La Couarde-sur-Mer', 11], ['Les Portes-en-Ré', 10], ['Loix', 10], ['La Flotte', 11], ['Saint-Clément-des-Baleines', 10]]) {
        const c = g(n, 2, -2);
        church(monParts, c[0], c[1], groundH(c[0], c[1]) - 0.3, h, false);
        churchDiscs(c[0], c[1]);
      }
      // feu du Fier (petit phare blanc à Trousse-Chemise)
      const ff = PL['Feu du Fier'];
      solid(ff[0], ff[1], 0.7);
      monParts.push({ g: CYL(0.45, 0.6, 4, 8), c: 0xfafafa, m: M(ff[0], groundH(ff[0], ff[1]) + 2, ff[1]) });
      monParts.push({ g: CONE(0.6, 0.8, 8), c: 0xd93a32, m: M(ff[0], groundH(ff[0], ff[1]) + 4.4, ff[1]) });
      // La Rochelle au loin : tours du Vieux-Port (Lanterne, Chaîne, Saint-Nicolas) + grues de La Pallice
      const lr = ll(46.1555, -1.1552);
      const tw = (dx, dz, r, h, top) => {
        monParts.push({ g: CYL(r, r * 1.1, h, 10), c: 0xd4c4a0, m: M(lr[0] + dx, h / 2, lr[1] + dz) });
        if (top) monParts.push({ g: CONE(r * 0.7, h * 0.5, 8), c: 0xc7b48c, m: M(lr[0] + dx, h + h * 0.25, lr[1] + dz) });
      };
      tw(-4, 0, 2.2, 13, true); tw(2, 3, 2.6, 11, false); tw(5, 1, 2.0, 12, false);
      const pal = ll(46.1600, -1.2210);
      for (let k = 0; k < 4; k++) {
        const x = pal[0] + k * 6, z = pal[1] + k * 2;
        monParts.push({ g: BOX(), c: 0xf2b134, m: M(x, 6, z, 0, 0, 0, 0.6, 12, 0.6) });
        monParts.push({ g: BOX(), c: 0xf2b134, m: M(x + 2.5, 12.2, z, 0, 0, 0.0, 8, 0.5, 0.5) });
      }
    }
    const monGeo = merge(monParts);
    group.add(new THREE.Mesh(monGeo, vcMat()), new THREE.Mesh(monGeo, inkThin()));

    // phares
    const bal = PL['Phare des Baleines'];
    const balY = Math.max(0.5, groundH(bal[0], bal[1]));
    W.beams.push(buildBaleines(group, bal[0], bal[1], balY - 0.4, bal[0] + 9, bal[1] + 7));
    W.obstacles.push({ x: bal[0], z: bal[1], r: 3, kind: 'phare', land: true });
    // phare, bâtiment des gardiens (en L), vieille tour
    solid(bal[0], bal[1], 2.9);
    for (let k = -2; k <= 2; k++) solid(bal[0] + k * 2.9, bal[1] + 6.5, 3.2);
    for (let k = -1; k <= 1; k++) solid(bal[0] - 6.5, bal[1] + k * 3.6, 3);
    solid(bal[0] + 9, bal[1] + 7, 3.7);
    for (const [name, bands, h, rr] of [
      ['Phare de Chanchardon', [0xfafafa, 0x22212b, 0xfafafa, 0x22212b], 15, 4.2],
      ['Phare des Baleineaux', [0xbdb8ad, 0xbdb8ad, 0xbdb8ad, 0xd93a32], 19, 4.6],
      ['Phare de Chauveau', [0xfafafa, 0xfafafa, 0xd93a32, 0xfafafa], 16, 4.0],
    ]) {
      const p = PL[name];
      W.beams.push(seaLighthouse(group, p[0], p[1], h, bands, rr));
      W.obstacles.push({ x: p[0], z: p[1], r: rr * 0.85, kind: 'phare' });
    }

    // pont
    const cross = GEO.control[4];
    W.bridge = buildBridge(group, GEO.bridge, cross[0], cross[1], (course.width || 42) * 0.5 + 6, W.obstacles);

    // --- végétation : pins (forêts de pins des dunes), tamaris, roses trémières près des maisons ---
    {
      const pines = [], tams = [], holly = [];
      for (const z of ZONES.pine) {
        const n = Math.round(z[2] * z[2] * 0.06 * (low ? 0.5 : 1));
        for (let k = 0; k < n; k++) {
          const r = z[2] * Math.sqrt(rnd()), a = rnd() * TAU;
          const x = z[0] + Math.cos(a) * r, zz = z[1] + Math.sin(a) * r;
          const d = landD(x, zz);
          if (d < 3) continue;
          if (inZones(ZONES.town, x, zz) > 0.3) continue;
          pines.push(M(x, groundH(x, zz, d) - 0.3, zz, 0, rnd() * TAU, (rnd() - 0.5) * 0.12, 0.8 + rnd() * 0.5));
        }
      }
      for (let k = 0; k < (low ? 60 : 160); k++) {
        const x = (-620 + rnd() * 800) * K, z = (-230 + rnd() * 440) * K, d = landD(x, z);
        if (d < 6 || d > 60) continue;
        tams.push(M(x, groundH(x, z, d) - 0.1, z, 0, rnd() * TAU, 0, 0.8 + rnd() * 0.6));
      }
      for (const L of houseLists) {
        for (let i = 0; i < L.length; i += 2) {
          _p3.setFromMatrixPosition(L[i]);
          const a = rnd() * TAU;
          holly.push(M(_p3.x + Math.cos(a) * 3.2, _p3.y + 0.2, _p3.z + Math.sin(a) * 3.2, 0, rnd() * TAU, 0, 0.9 + rnd() * 0.4));
        }
      }
      if (pines.length) group.add(...instanced(pineGeo(), vcMat(), pines, inkThin()));
      if (tams.length) group.add(...instanced(tamariskGeo(), vcMat(), tams));
      if (holly.length) group.add(...instanced(hollyhockGeo(), vcMat(), holly));
    }

    // --- marais salants : damier de bassins (eau claire / rosée) + tas de sel blancs ---
    {
      const pans = [], salts = [];
      const panGeo = new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2);
      const panCol = [];
      const palette = [0x7fb8cf, 0x6fa9c4, 0xb79bb8, 0x8cc2bd, 0xa9b9c7, 0xc9a9c0];
      for (const z of ZONES.marsh) {
        const cell = 5.2, ang = rnd() * PI;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const n = Math.ceil(z[2] / cell);
        for (let i = -n; i <= n; i++) {
          for (let j = -n; j <= n; j++) {
            const lx = i * cell, lz = j * cell * 0.75;
            const x = z[0] + lx * ca - lz * sa, zz = z[1] + lx * sa + lz * ca;
            if ((x - z[0]) ** 2 + (zz - z[1]) ** 2 > z[2] * z[2]) continue;
            const d = landD(x, zz);
            if (d < 3) continue;
            if (inZones(ZONES.town, x, zz) > 0.05) continue;
            const y = groundH(x, zz, d) + 0.06;
            pans.push(M(x, y, zz, 0, -ang, 0, cell - 0.9, 1, cell * 0.75 - 0.9));
            panCol.push(palette[Math.floor(rnd() * palette.length)]);
            if (rnd() < 0.18) salts.push(M(x + (cell / 2) * ca, y, zz + (cell / 2) * sa, 0, rnd() * TAU, 0, 0.8 + rnd() * 0.5));
          }
        }
      }
      if (pans.length) {
        const mat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: TT.toonGradient() });
        const im = new THREE.InstancedMesh(panGeo, mat, pans.length);
        for (let i = 0; i < pans.length; i++) {
          im.setMatrixAt(i, pans[i]);
          im.setColorAt(i, _col.setHex(panCol[i]).multiplyScalar(0.6));
        }
        im.frustumCulled = false;
        group.add(im);
      }
      if (salts.length) group.add(...instanced(saltGeo(), vcMat(), salts, inkThin()));
      W.saltCount = salts.length;
      W.panCount = pans.length;
    }

    // --- parcs à huîtres (tables en rangées sur l'estran) et bouchots (alignements de pieux) ---
    {
      const tables = [], posts = [];
      const half = (course.width || 42) * 0.5 + 6;
      const offTrack = (x, z) => !course.distanceToCenterline || course.distanceToCenterline(x, z) > half;
      // le long de la côte nord : on suit les sommets du polygone et on pose des rangées sur l'estran
      const re = GEO.polys.re;
      const zonesOy = [g('Rivedoux-Plage', 10, -20), g('La Flotte', 26, -6), g('Loix', -6, -22), g('Pointe du Grouin', -14, 4), g('Ars-en-Ré', 12, -26), g('Feu du Fier', 6, 12), g('La Patache', 14, 8)];
      for (const zc of zonesOy) {
        // point de côte le plus proche, normale vers la mer
        let bi = 0, bd = 1e9;
        for (let i = 0; i < re.length; i++) { const d = (re[i][0] - zc[0]) ** 2 + (re[i][1] - zc[1]) ** 2; if (d < bd) { bd = d; bi = i; } }
        const c0 = re[bi];
        const gd = landGrad(c0[0], c0[1]);
        const sx = -gd.x, sz = -gd.z; // vers la mer
        const tx = -sz, tz = sx;
        for (let row = 0; row < 4; row++) {
          for (let k = -5; k <= 5; k++) {
            const x = c0[0] + sx * (6 + row * 3.2) + tx * k * 3.6, z = c0[1] + sz * (6 + row * 3.2) + tz * k * 3.6;
            const d = landD(x, z);
            if (d > -2 || d < -16 || !offTrack(x, z)) continue;
            tables.push(M(x, -0.15, z, 0, Math.atan2(tx, tz) + PI / 2, 0));
          }
        }
      }
      const zonesBo = [g('Pointe du Grouin', 30, -20), g('Loix', -30, -40), g('Plage de la Loge', 20, -6), g('La Flotte', 50, -24), g('Plage nord de Rivedoux-plage', -10, -30)];
      for (const zc of zonesBo) {
        let bi = 0, bd = 1e9;
        for (let i = 0; i < re.length; i++) { const d = (re[i][0] - zc[0]) ** 2 + (re[i][1] - zc[1]) ** 2; if (d < bd) { bd = d; bi = i; } }
        const c0 = re[bi];
        const gd = landGrad(c0[0], c0[1]);
        const sx = -gd.x, sz = -gd.z, tx = -sz, tz = sx;
        for (let line = 0; line < 3; line++) {
          for (let k = 0; k < 26; k++) {
            const x = c0[0] + sx * (10 + k * 0.9) + tx * (line * 4 - 4), z = c0[1] + sz * (10 + k * 0.9) + tz * (line * 4 - 4);
            const d = landD(x, z);
            if (d > -3 || !offTrack(x, z)) continue;
            posts.push(M(x, 0, z, (rnd() - 0.5) * 0.08, rnd() * TAU, (rnd() - 0.5) * 0.08, 1, 0.9 + rnd() * 0.2, 1));
          }
        }
      }
      W.decorPts = tables.concat(posts).map((m) => [m.elements[12], m.elements[14]]);
      if (tables.length) group.add(...instanced(oysterGeo(), vcMat(), tables));
      if (posts.length) group.add(...instanced(bouchotGeo(), vcMat(), posts));
      W.oysterTables = tables.length;
      W.bouchots = posts.length;
    }

    // --- pluie, éclair ---
    const rain = makeRain(low ? 900 : 2200);
    scene.add(rain);
    const bolt = makeBolt();
    scene.add(bolt);

    // --- houle de tempête (physique + rendu) ---
    const SW = { L: 170, A: 8.0, dir: Math.atan2(-0.574, 0.819) };
    if (TT.Water && TT.Water.setStorm) {
      TT.Water.setStorm({
        waves: [
          { L: SW.L, A: SW.A, dir: SW.dir, phi: 0 },
          { L: 128, A: 1.3, dir: SW.dir + 0.24, phi: 2.1 },
          { L: 96, A: 0.7, dir: SW.dir - 0.33, phi: 4.4 },
        ],
        frame: { ox: FRAME.ox, oz: FRAME.oz, ax: FRAME.ax, az: FRAME.az, nx: FRAME.nx, nz: FRAME.nz },
        coast: { u0: FRAME.u0, du: FRAME.du, v: FRAME.vc },
        uIn: [-30 * K, 120 * K], uOut: [690 * K, 905 * K], vOn: [6, 44 * K], vFar: [330 * K, 430 * K], velK: 0.8,
      });
    }
    W.stormWave = SW;

    // --- abscisses des repères (météo) ---
    const prog = (p) => course.progress(new V3(p[0], 0, p[1])).s;
    const C = GEO.control;
    W.sMarks = { pont: prog(C[4]), steMarie: prog(C[8]), ars: prog(C[14]), baleines: prog(C[18]), lizay: prog(C[20]), trousse: prog(C[23]) };
    const SM = W.sMarks;
    W.weatherAt = function (s) {
      return sstep(SM.pont - 30 * K, SM.steMarie - 10 * K, s) * (1 - sstep(SM.ars + 120 * K, SM.lizay, s));
    };

    // --- minimap : polygones (île en entier, morceaux de continent proches) ---
    W.lands = [{ pts: GEO.polys.re, main: true }, { pts: GEO.polys.main }, { pts: GEO.polys.oleron }, { pts: GEO.polys.aix }];

    // --- contact jet ski ↔ terre (berges solides, glisse) ---
    const MARGIN = 1.8;
    W.landContact = function (x, z, margin, out) {
      const d = landD(x, z) + (margin == null ? MARGIN : margin);
      if (d < -0.35) return false;
      const gd = landGrad(x, z);
      out.nx = -gd.x; out.nz = -gd.z; out.pen = d;
      return true;
    };
    W.contact = function (ski, out) {
      const p = ski.position;
      // sous le tablier du pont ou en l'air au-dessus de la plage : pas de berge
      return W.landContact(p.x, p.z, ski.bankPad > 0 ? MARGIN + ski.bankPad : MARGIN, out);
    };
    W.landD = landD;
    W.groundAt = (x, z) => groundH(x, z);
    W.isLand = (x, z) => landD(x, z) > 0;
    // marche (TT.OnFoot) : sol = terrain ; « terre » = île ou sable à fleur d'eau (banc, estran) ;
    // mer calme un peu sous 0 (tout le sable de l'île est « sec » : descente au plus près du jet ski)
    W.foot = {
      heightAt: (x, z) => groundH(x, z),
      waterAt: () => -0.15,
      isLand: (x, z) => { const d = landD(x, z); return d > 0 || groundH(x, z, d) > -0.12; },
      normalAt(x, z, out) {
        const e = 1.2;
        const gx = (groundH(x + e, z) - groundH(x - e, z)) / (2 * e), gz = (groundH(x, z + e) - groundH(x, z - e)) / (2 * e);
        const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
        return (out || new V3()).set(-gx * inv, inv, -gz * inv);
      },
      solids: footSolids,
      // le jet ski reste à 2–3 m du bord (berges) : plage cherchée un peu plus loin, à moins de 4 m (REMONTER)
      dismountR: [2.3, 2.7, 3.1, 3.5],
    };

    // --- météo ---
    const sky = { dome: scene.getObjectByName('skyDome'), clouds: scene.getObjectByName('clouds') };
    const domeU = sky.dome && sky.dome.material && sky.dome.material.uniforms;
    const cloudU = sky.clouds && sky.clouds.children[0] && sky.clouds.children[0].material && sky.clouds.children[0].material.uniforms;
    const lights = course.lights || {};
    const WX = { w: -1, flash: 0, nextBolt: 3, boltT: 0, musicStorm: null, seaY: 0, rollT: 2, gullT: 3, sprayT: 0 };
    W.wx = WX;
    let prevDomeHook = null;
    if (sky.dome) {
      prevDomeHook = sky.dome.onBeforeRender;
      // après sky.update (qui remet l'éclair à 0 hors thème « storm ») : éclairs de la météo du niveau
      sky.dome.onBeforeRender = function () {
        if (domeU) domeU.uFlash.value = Math.max(domeU.uFlash.value, WX.flash);
      };
    }
    const colTmp = new THREE.Color();
    const sunDirSun = new V3(0.4, 0.8, 0.3).normalize();
    function applyWeather(w) {
      const S = SUNNY, T = STORMY;
      if (domeU) {
        lerpHex(domeU.uTop.value, S.top, T.top, w);
        lerpHex(domeU.uMid.value, S.mid, T.mid, w);
        lerpHex(domeU.uHorizon.value, S.horizon, T.horizon, w);
        lerpHex(domeU.uWarm.value, S.warm, T.warm, w);
        lerpHex(domeU.uGlow.value, S.glow, T.glow, w);
        domeU.uDisc.value = 1 - sstep(0.15, 0.5, w);
        domeU.uSun.value.copy(sunDirSun);
      }
      if (cloudU) {
        lerpHex(cloudU.uLight.value, S.cLight, T.cLight, w);
        lerpHex(cloudU.uMid.value, S.cMid, T.cMid, w);
        lerpHex(cloudU.uShade.value, S.cShade, T.cShade, w);
        lerpHex(cloudU.uRim.value, S.cRim, T.cRim, w);
        lerpHex(cloudU.uHorizon.value, S.horizon, T.horizon, w);
      }
      if (scene.fog) {
        lerpHex(scene.fog.color, S.fog, T.fog, w);
        const wf = Math.pow(w, 0.6);
        scene.fog.near = lerp(S.fogNear, T.fogNear, wf);
        scene.fog.far = lerp(S.fogFar, T.fogFar, wf);
      }
      if (scene.background && scene.background.isColor) lerpHex(scene.background, S.fog, T.fog, w);
      if (lights.sun) { lerpHex(lights.sun.color, S.sun, T.sun, w); lights.sun.intensity = lerp(S.sunI, T.sunI, w); }
      if (lights.hemi) { lerpHex(lights.hemi.color, S.hemiS, T.hemiS, w); lerpHex(lights.hemi.groundColor, S.hemiG, T.hemiG, w); }
      const U = TT.Water && TT.Water.uniforms;
      if (U && U.uDeep) {
        lerpHex(U.uDeep.value, S.deep, T.deep, w);
        lerpHex(U.uMid.value, S.mid2, T.mid2, w);
        lerpHex(U.uShallow.value, S.shallow, T.shallow, w);
      }
      if (TT.Water && TT.Water.setStormLook) TT.Water.setStormLook(w);
    }
    W.applyWeather = applyWeather;
    applyWeather(0);
    W.forceWeather = null; // tests : forcer une valeur 0..1

    const _cp = new V3(), _sp = { mask: 0, height: 0, eta: 0 };
    W.postCamera = function (dt, time, camera, racers) {
      if (!camera) return;
      let player = null;
      if (racers) for (let i = 0; i < racers.length; i++) if (racers[i] && racers[i].isPlayer) player = racers[i];
      // menus (pas de joueur) : soleil de La Flotte
      const s = player && player.progress ? player.progress.s : 0;
      let target = W.weatherAt(s);
      if (W.forceWeather != null) target = W.forceWeather;
      WX.w = WX.w < 0 ? target : TT.damp(WX.w, target, 1.2, dt);
      const w = WX.w;
      // éclairs
      WX.flash = Math.max(0, WX.flash - dt * 4.5);
      WX.nextBolt -= dt;
      if (w > 0.45 && WX.nextBolt <= 0) {
        WX.nextBolt = 1.8 + Math.random() * 4.5 * (1.4 - w);
        WX.flash = 0.8 + Math.random() * 0.4;
        WX.boltT = 0.22;
        const a = Math.random() * TAU, dist = 160 + Math.random() * 260;
        const bx = camera.position.x + Math.cos(a) * dist, bz = camera.position.z + Math.sin(a) * dist;
        shapeBolt(bolt, bx, bz, 190, Math.random);
        if (domeU) domeU.uFlashDir.value.set(Math.cos(a), 0.25, Math.sin(a)).normalize();
        if (sndInit()) thunder(0.25 + dist / 600, clamp(1.1 - dist / 600, 0.4, 1) * w);
      }
      WX.boltT = Math.max(0, WX.boltT - dt);
      bolt.material.opacity = WX.boltT > 0 ? (Math.sin(WX.boltT * 90) > -0.3 ? 1 : 0.2) : 0;
      bolt.visible = WX.boltT > 0;
      applyWeather(w);
      if (lights.hemi) lights.hemi.intensity = lerp(0.65, 0.62, w) + WX.flash * 0.9;
      if (lights.ambient) lights.ambient.intensity = 0.12 + WX.flash * 0.25;
      // pluie
      rain.visible = w > 0.05;
      const ru = rain.material.uniforms;
      ru.uCam.value.copy(camera.position);
      ru.uTime.value = time % 1000;
      ru.uAmt.value = sstep(0.1, 0.7, w);
      ru.uFlash.value = WX.flash;
      ru.uWind.value.set(7 * Math.cos(SW.dir), 7 * Math.sin(SW.dir));
      // faisceaux des phares : visibles quand il fait sombre
      for (const b of W.beams) {
        b.beams.rotation.y = time * 0.8;
        b.mat.opacity = 0.03 + 0.42 * w;
      }
      // faune marine plus profonde (les creux de 9 m ne la découvrent pas), mouettes absentes dans la tempête
      const SL = TT.SeaLife && TT.SeaLife.root;
      if (SL) { SL.position.y = -6 - 26 * w; SL.updateMatrix(); } // racine en matrixAutoUpdate = false
      // fond marin générique de sealife (sable à −9 m, lagons autour des obstacles) : remplacé par le terrain de l'île
      const SLM = TT.SeaLife && TT.SeaLife.meshes;
      // sauf les tortues géantes : elles nagent en surface (houle comprise) et on monte dessus → pas de décalage
      if (SL && SLM && SLM.giant) { SLM.giant.position.y = -SL.position.y; SLM.giant.updateMatrix(); }
      if (SLM) for (const k of SEABED) if (SLM[k]) SLM[k].visible = false;
      if (TT.Birds && TT.Birds.setVisible) TT.Birds.setVisible(w < 0.5);
      // embruns : gerbes au sommet des crêtes proches de la caméra
      WX.sprayT -= dt;
      if (w > 0.3 && WX.sprayT <= 0 && TT.FX && TT.FX.splash && TT.Water && TT.Water.stormAt) {
        WX.sprayT = 0.22;
        const a = Math.random() * TAU, r = 12 + Math.random() * 55;
        _cp.set(camera.position.x + Math.cos(a) * r, 0, camera.position.z + Math.sin(a) * r);
        TT.Water.stormAt(_cp.x, _cp.z, _sp);
        const amp = SW.A;
        if (_sp.mask > 0.5 && _sp.eta > amp * 0.9) {
          _cp.y = TT.Water.heightAt(_cp.x, _cp.z);
          TT.FX.splash(_cp, 0.25 + 0.25 * _sp.mask);
        }
      }
      // sons
      if (player && sndInit()) {
        sndSet(SND.wind, 0.05 + 0.5 * w, 0.6);
        sndSet(SND.rain, 0.32 * sstep(0.1, 0.7, w), 0.6);
        let m = 0;
        if (TT.Water && TT.Water.stormAt) { TT.Water.stormAt(player.ski.position.x, player.ski.position.z, _sp); m = _sp.mask; }
        sndSet(SND.surf, 0.06 + 0.4 * m * w, 0.5);
        WX.rollT -= dt;
        if (m > 0.35 && WX.rollT <= 0) { WX.rollT = 3 + Math.random() * 3; roller(0.5 + 0.5 * m); }
      }
      // musique : piste « Mer agitée » dans la tempête, « Lagon » au soleil (pendant la course seulement)
      if (player && !player.finished && TT.Audio && TT.Audio.music) {
        const wantStorm = WX.musicStorm ? w > 0.3 : w > 0.55;
        if (wantStorm !== WX.musicStorm) {
          WX.musicStorm = wantStorm;
          try { TT.Audio.music('race', wantStorm ? 4 : 1); } catch (e) {}
        }
      }
      if (W.life && W.life.postCamera) W.life.postCamera(dt, time, camera, racers, w);
    };

    W.update = function (dt, time, camera, racers) {
      if (W.life && W.life.update) W.life.update(dt, time, camera, racers, WX.w < 0 ? 0 : WX.w);
    };

    // --- vie de l'île (re_life.js) ---
    if (TT.ReLife && TT.ReLife.build) {
      try { W.life = TT.ReLife.build(scene, group, { world: W, course, quality: opts.quality, ll, places: PL, rnd }); }
      catch (e) { console.warn('[Re] ReLife.build', e); W.life = null; }
    }

    W.dispose = function () {
      if (TT.Water && TT.Water.setStorm) TT.Water.setStorm(null);
      if (TT.Water && TT.Water.setStormLook) TT.Water.setStormLook(0);
      if (sky.dome) sky.dome.onBeforeRender = prevDomeHook || function () {};
      if (TT.SeaLife && TT.SeaLife.root) { TT.SeaLife.root.position.y = 0; TT.SeaLife.root.updateMatrix(); }
      const SLM = TT.SeaLife && TT.SeaLife.meshes;
      if (SLM && SLM.giant) { SLM.giant.position.y = 0; SLM.giant.updateMatrix(); }
      if (SLM) for (const k of SEABED) if (SLM[k]) SLM[k].visible = true;
      if (TT.Birds && TT.Birds.setVisible) TT.Birds.setVisible(true);
      if (W.life && W.life.dispose) { try { W.life.dispose(); } catch (e) {} }
      for (const o of [rain, bolt]) { if (o.parent) o.parent.remove(o); o.geometry.dispose(); o.material.dispose(); }
      sndStop();
      if (lights.ambient) lights.ambient.intensity = 0.12;
      LD.d = null;
      FRAME = null;
      BANK = null;
    };
    W.buildMs = Math.round(performance.now() - t0);
    W.stats = () => ({ buildMs: W.buildMs, oysters: W.oysterTables, bouchots: W.bouchots, salt: W.saltCount, pans: W.panCount, sMarks: W.sMarks });
    return W;
  };
})();
