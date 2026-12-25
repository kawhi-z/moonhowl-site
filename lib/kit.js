// 与 app-2.0/Packages/MoonhowlEngine 的 Board.recommended(includePro:false) 保持一致
export const STORE = 'https://apps.apple.com/app/id6849438827';
export const COLORS = { ground:'#2A0608', surface:'#4A0F13', raised:'#6D171C', sky:'#7A1419', cream:'#F0D9A0', text:'#F6EAD0', muted:'#DBB8A5', blood:'#FF736B', village:'#8FC4F2', ink:'#140406', lamp:'#FFCE5A' };
export const ROLES = {
  werewolf:{ team:'wolves', name:'Werewolf', tip:'Wake with the pack and choose a victim each night.' },
  villager:{ team:'village', name:'Villager', tip:'No night power. Watch, talk and vote.' },
  seer:{ team:'village', name:'Seer', tip:'Each night, check whether one player is a wolf.' },
  witch:{ team:'village', name:'Witch', tip:'One healing potion, one poison. Once each per game.' },
  hunter:{ team:'village', name:'Hunter', tip:'When you die, you may take one player with you.' },
  bodyguard:{ team:'village', name:'Bodyguard', tip:'Protect one player each night.' },
  cupid:{ team:'village', name:'Cupid', tip:'On the first night, link two players as lovers.' },
};
export const wolfCount = n => n<=5?1:n<=8?2:n<=11?3:n<=15?4:n<=18?5:6;
export function board(players){
  const n=Math.min(20,Math.max(4,players)), w=wolfCount(n), pool=['seer','witch','hunter','bodyguard','cupid'];
  const roles=[...Array(w).fill('werewolf'),...pool.slice(0,Math.min(5,Math.max(1,Math.floor((n-w)/2))))];
  while(roles.length<n) roles.push('villager');
  return roles;
}
