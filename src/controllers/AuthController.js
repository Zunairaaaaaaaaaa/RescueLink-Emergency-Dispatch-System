// Controllers translate HTTP to service calls; no database access here (NFR-13).
class AuthController {
  constructor(authService) {
    this.authService = authService;
  }

  signup = async (req, res) => {
    const user = await this.authService.registerUser(req.body);
    res.status(201).json({ user });
  };

  login = async (req, res) => {
    res.json(await this.authService.authenticateUser(req.body));
  };

  me = (req, res) => {
    res.json({ user: req.user });
  };
}

module.exports = AuthController;
