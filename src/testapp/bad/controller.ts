import { Route } from "$lib/rest/route.js";
import { StatusCodes } from "http-status-codes";

const { get, post, put, destroy, patch } = Route("Accounts", "/accounts");

get(`/`, (req, res) => {

  res.status(StatusCodes.OK).json({
    data: [
      { accountNo: "00001", balance: 2000 },
      { accountNo: "00003", balance: 5000 }
    ]
  });
});

post(`/`, (req, res) => {

  res.status(StatusCodes.OK).json({
    data: req.body
  });
});

put(`/:id`, (req, res) => {
  res.status(StatusCodes.OK).json({
    data: {
      ...req.body
    }
  });
});

destroy(`/:id?`, async (req, res) => {
  res.status(StatusCodes.OK).json({ message: "Account removed" });
});


patch(`/:id`, (req, res) => {

  res.status(StatusCodes.OK).json({
    data: {
      ...req.body,
      balance: 15000
    }
  });
});


