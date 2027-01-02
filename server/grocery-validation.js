const patterns={
  zepto:/^https:\/\/www\.(?:zepto|zeptonow)\.com\/pn\/[\w%-]+\/pvid\/[\w-]+$/,
  blinkit:/^https:\/\/blinkit\.com\/prn\/[\w%-]+\/prid\/\d+$/,
  instamart:/^https:\/\/(?:instamart\.in\/p|www\.swiggy\.com\/instamart\/item)\/[\w%-]+$/
};

export function publicListing(storeId,row) {
  if(!Object.hasOwn(patterns,storeId)||!row||!patterns[storeId].test(row.buyUrl)
      ||typeof row.name!=='string'||!row.name.trim()||row.name.length>180||typeof row.unit!=='string'
      ||!row.unit.trim()||row.unit.length>45||!Number.isFinite(row.price)||row.price<=0||row.price>100000)return;
  return {name:row.name.trim(),unit:row.unit.trim(),price:row.price,buyUrl:row.buyUrl,storeId};
}

export function pinListing(row,now=Date.now()) {
  const item=publicListing(row?.storeId,row);
  const at=Date.parse(row?.updatedAt);
  if(!item || !/^[1-9]\d{5}$/.test(row.pincode) || typeof row.pincode!=='string' || row.pincode!==row.confirmedPin
    || !Number.isFinite(at)||at>now+60000||now-at>30*60000||row.inStock!==true||row.standardPrice!==true)return;
  return {...item,pincode:row.pincode,updatedAt:new Date(Math.min(at,now)).toISOString(),approximate:false,source:'grocery-bot'};
}
