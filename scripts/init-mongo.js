// mongosh, run once by the official MongoDB image on a fresh volume.
const database = db.getSiblingDB(process.env.MONGO_INITDB_DATABASE);
database.createUser({
 user: 'pindrop',
 pwd: process.env.MONGO_APP_PASSWORD,
 roles: [{ role: 'readWrite', db: database.getName() }]
});
