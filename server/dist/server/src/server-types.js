export const rejectUpgrade = (socket, statusCode) => {
    const statusText = {
        400: 'Bad Request',
        403: 'Forbidden',
        404: 'Not Found',
    }[statusCode];
    socket.end(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\n\r\n`);
};
