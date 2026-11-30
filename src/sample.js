// A ready-made sample trip so testers can see branches right away.
import { addStop, branchOff, updateBranch, updateStop } from './db.js';

const P = (name, lat, lon, category, locality, next) => ({ name, lat, lon, category, locality, address: locality, next });

const DAY1 = [
  P('30th Street Station', 39.9557, -75.182, 'Station', 'Philadelphia, PA', { mode: 'transit', route: 0 }),
  P('Moynihan Train Hall', 40.7523, -73.9967, 'Station', 'New York, NY', { mode: 'walk', route: 0 }),
  P('High Line', 40.748, -74.0048, 'Park', 'New York, NY', { mode: 'walk', route: 0 }),
  P('Chelsea Market', 40.7424, -74.006, 'Market', 'New York, NY', { mode: 'taxi', route: 0 }),
  P('Times Square', 40.758, -73.9855, 'Attraction', 'New York, NY', { mode: 'transit', route: 0 }),
];
const DAY2 = [
  P('Central Park', 40.7829, -73.9654, 'Park', 'New York, NY', { mode: 'walk', route: 0 }),
  P('Metropolitan Museum of Art', 40.7794, -73.9632, 'Museum', 'New York, NY', { mode: 'taxi', route: 0 }),
  P('Top of the Rock', 40.7593, -73.9794, 'Viewpoint', 'New York, NY', { mode: 'walk', route: 0 }),
  P('Grand Central Terminal', 40.7527, -73.9772, 'Station', 'New York, NY', { mode: 'transit', route: 0 }),
];
const BROOKLYN = [
  P('Brooklyn Bridge', 40.7061, -73.9969, 'Bridge', 'New York, NY', { mode: 'walk', route: 0 }),
  P('DUMBO', 40.7033, -73.9881, 'Neighborhood', 'Brooklyn, NY', { mode: 'walk', route: 0 }),
  P('Brooklyn Bridge Park', 40.7003, -73.9967, 'Park', 'Brooklyn, NY', { mode: 'transit', route: 0 }),
];

export async function seedSample(key, me) {
  const by = { createdBy: me.name, updatedBy: me.name };
  const mainStops = [];
  let order = 0;
  for (const p of DAY1) {
    const s = { ...p, day: 0, order: order++, branchId: 'main', ...by, osmValue: '', infoChecked: false };
    const id = await addStop(key, s);
    mainStops.push({ id, ...s });
  }
  order = 0;
  for (const p of DAY2) {
    const s = { ...p, day: 1, order: order++, branchId: 'main', ...by, osmValue: '', infoChecked: false };
    const id = await addStop(key, s);
    mainStops.push({ id, ...s });
  }
  await updateBranch(key, 'main', { dayCount: 2 });
  const main = { id: 'main', dayCount: 2 };

  // Branch 1: swap the second day for Brooklyn.
  const b1 = await branchOff(key, {
    source: main,
    sourceStops: mainStops,
    name: 'Brooklyn day',
    note: 'Spend Saturday across the bridge instead of uptown.',
    me,
    colorIndex: 1,
    order: 1,
  });
  const day2 = mainStops.filter((s) => s.day === 1);
  for (let i = 0; i < BROOKLYN.length; i++) {
    const copyId = b1.idMap[day2[i].id];
    await updateStop(key, copyId, {
      ...BROOKLYN[i],
      photoUrl: '',
      description: '',
      infoChecked: false,
      updatedBy: me.name,
    });
  }

  // Branch 2: drive up instead of taking the train.
  const b2 = await branchOff(key, {
    source: main,
    sourceStops: mainStops,
    name: 'Drive up instead',
    note: 'Rent a car Friday morning and park near Penn Station.',
    me,
    colorIndex: 2,
    order: 2,
  });
  await updateStop(key, b2.idMap[mainStops[0].id], { next: { mode: 'drive', route: 0 }, updatedBy: me.name });
  await updateStop(key, b2.idMap[mainStops[1].id], {
    ...P('Hudson Yards', 40.7538, -74.002, 'Neighborhood', 'New York, NY', { mode: 'walk', route: 0 }),
    photoUrl: '',
    description: '',
    infoChecked: false,
    note: 'Park in a garage here for the weekend.',
    updatedBy: me.name,
  });
}
