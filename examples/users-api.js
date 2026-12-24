const express = require("express");

const app = express();
app.use(express.json());

const users = [
  { id: 1, name: "Asha", email: "asha@example.com" },
  { id: 2, name: "Ravi", email: "ravi@example.com" },
];

/** List all users. Responds 200 with an array. */
app.get("/users", (req, res) => {
  res.json(users);
});

/** Get one user by id. Responds 200 with the user, or 404 with { error } when there is no such user. */
app.get("/users/:id", (req, res) => {
  const user = users.find((u) => u.id === Number(req.params.id));
  res.json(user ?? {});
});

/** Create a user. Responds 201 with the new user, or 400 with { error } when name or email is missing. */
app.post("/users", (req, res) => {
  const { name, email } = req.body ?? {};
  if (!name || !email) return res.status(400).json({ error: "name and email are required" });
  const user = { id: Math.max(0, ...users.map((u) => u.id)) + 1, name, email };
  users.push(user);
  res.status(201).json(user);
});

/** Delete a user. Responds 204 with no body, or 404 with { error } when there is no such user. */
app.delete("/users/:id", (req, res) => {
  const at = users.findIndex((u) => u.id === Number(req.params.id));
  if (at === -1) return res.status(404).json({ error: "user not found" });
  users.splice(at, 1);
  res.status(204).end();
});

app.listen(3000);
