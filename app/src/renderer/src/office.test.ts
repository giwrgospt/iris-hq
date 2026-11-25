import {it,expect} from 'vitest'
import card from './card.generated.json'
import coords from './office-coordinates.json'
import {contains,EDGES,ROOM_DOORS,ROOM_REGIONS,ROOM_SEATS,roomKeys,shortest,validateCoordinates,WORK_HOME,type Room} from './office-model'
it('maps all rooms and allocates one unique work seat per member',()=>{expect(validateCoordinates(coords)).toBe(true);expect(new Set(Object.values(WORK_HOME).map(x=>x.join(','))).size).toBe(card.team.length);expect(WORK_HOME[card.team[0].name]).toEqual(ROOM_SEATS[card.team[0].worksIn as Room][0]);for(const r of roomKeys){expect(ROOM_DOORS[r]).toBeDefined();expect(ROOM_SEATS[r].every(s=>contains(ROOM_REGIONS[r],s))).toBe(true)}})
it('every path is a contiguous sequence of mapped corridor edges',()=>{for(const a of roomKeys)for(const b of roomKeys){const path=shortest(a,b);expect(path[0]).toBe(a);expect(path.at(-1)).toBe(b);path.slice(1).forEach((p,i)=>expect(EDGES.some(e=>e.includes(p)&&e.includes(path[i]))).toBe(true))}})
